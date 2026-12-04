import Device from '../src/models/Device';
import Product from '../src/models/Product';
import License from '../src/models/License';
import User from '../src/models/User';
import {
  claimLicense,
  renewDeviceLicense,
  sweepExpiredLicenses,
  grantModeLicenses,
  releaseMismatchedLicense,
} from '../src/services/license.service';
import { api, createUser, loginAs, authHeader } from './helpers';

const makeProduct = async (overrides: any = {}) =>
  Product.create({
    sku: overrides.sku || `TEST-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: 'Test Product',
    mode: 'cloud',
    billingType: 'one_time',
    mrp: 1000,
    dealerDiscounts: { silver: 0, gold: 0, platinum: 0 },
    graceDays: 3,
    validityDays: 30,
    isActive: true,
    ...overrides,
  });

const makeLicense = async (product: any, ownerId: any, overrides: any = {}) =>
  License.create({
    licenseKey: `NV-TEST-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    productSku: product.sku,
    ownerId,
    status: 'unused',
    pricePaid: 0,
    licenseSource: 'purchased',
    ...overrides,
  });

const makeDevice = async (overrides: any = {}) =>
  Device.create({
    deviceId: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: 'Test TV',
    mode: 'cloud',
    activated: false,
    ...overrides,
  });

describe('license.service — claimLicense', () => {
  it('claims a valid license, binds it and auto-activates the device', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const product = await makeProduct({ mode: 'cloud' });
    const lic = await makeLicense(product, dealer._id);
    const device = await makeDevice({ mode: 'cloud', createdBy: dealer._id });

    const res = await claimLicense(lic.licenseKey, device);
    expect(res.ok).toBe(true);

    const freshDevice = await Device.findById(device._id);
    expect(freshDevice!.activated).toBe(true);
    expect(String(freshDevice!.licenseId)).toBe(String(lic._id));
    expect(freshDevice!.licenseSource).toBe('purchased');
    expect(freshDevice!.expiresAt).toBeTruthy();

    const freshLic = await License.findById(lic._id);
    expect(freshLic!.status).toBe('active');
    expect(String(freshLic!.boundDeviceId)).toBe(String(device._id));
  });

  it('rejects a license whose product mode does not match the device', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const product = await makeProduct({ mode: 'usb' });
    const lic = await makeLicense(product, dealer._id);
    const device = await makeDevice({ mode: 'cloud', createdBy: dealer._id });

    const res = await claimLicense(lic.licenseKey, device);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/mode/i);
  });

  it('rejects a license owned outside the device scope', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const { user: stranger } = await createUser({ role: 'dealer' });
    const product = await makeProduct({ mode: 'cloud' });
    const lic = await makeLicense(product, stranger._id);
    const device = await makeDevice({ mode: 'cloud', createdBy: dealer._id });

    const res = await claimLicense(lic.licenseKey, device, [String(dealer._id)]);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/belong/i);
  });

  it('rejects claiming an already-active license on a second device', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const product = await makeProduct({ mode: 'cloud' });
    const lic = await makeLicense(product, dealer._id);
    const d1 = await makeDevice({ mode: 'cloud', createdBy: dealer._id });
    const d2 = await makeDevice({ mode: 'cloud', createdBy: dealer._id });

    expect((await claimLicense(lic.licenseKey, d1)).ok).toBe(true);
    const res2 = await claimLicense(lic.licenseKey, d2);
    expect(res2.ok).toBe(false);
    expect(res2.error).toMatch(/active|available|status/i);
  });

  it('releases a stale expired binding so a new license can be claimed', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const product = await makeProduct({ mode: 'cloud' });
    const oldLic = await makeLicense(product, dealer._id, {
      status: 'active',
      boundDeviceId: undefined,
      graceEndsAt: new Date(Date.now() - 86400000), // past grace
    });
    const device = await makeDevice({
      mode: 'cloud',
      createdBy: dealer._id,
      licenseId: oldLic._id,
      activated: false,
      deactivatedReason: 'expired',
    });
    const newLic = await makeLicense(product, dealer._id);

    const res = await claimLicense(newLic.licenseKey, device);
    expect(res.ok).toBe(true);

    const freshDevice = await Device.findById(device._id);
    expect(String(freshDevice!.licenseId)).toBe(String(newLic._id));
    expect(freshDevice!.activated).toBe(true);
    expect(freshDevice!.deactivatedReason).toBeNull();

    // Old license retired + unbound — sweep can never touch this device via it.
    const freshOld = await License.findById(oldLic._id);
    expect(freshOld!.status).toBe('expired');
    expect(freshOld!.boundDeviceId).toBeUndefined();
  });

  it('does NOT reactivate a manually deactivated device on claim', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const product = await makeProduct({ mode: 'cloud' });
    const lic = await makeLicense(product, dealer._id);
    const device = await makeDevice({
      mode: 'cloud',
      createdBy: dealer._id,
      activated: false,
      deactivatedReason: 'manual',
    });

    const res = await claimLicense(lic.licenseKey, device);
    expect(res.ok).toBe(true);
    const fresh = await Device.findById(device._id);
    expect(fresh!.activated).toBe(false);
    expect(fresh!.deactivatedReason).toBe('manual');
  });
});

describe('license.service — renewDeviceLicense', () => {
  it('renews from the old expiry, retires the old license and links the new one', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const product = await makeProduct({ mode: 'cloud', validityDays: 30, graceDays: 3 });
    const oldLic = await makeLicense(product, dealer._id, {
      status: 'active',
      startsAt: new Date(Date.now() - 20 * 86400000),
      expiresAt: new Date(Date.now() + 10 * 86400000), // 10 days left
      graceEndsAt: new Date(Date.now() + 13 * 86400000),
    });
    const device = await makeDevice({
      mode: 'cloud',
      createdBy: dealer._id,
      licenseId: oldLic._id,
      activated: true,
    });
    oldLic.boundDeviceId = device._id;
    await oldLic.save();
    const newLic = await makeLicense(product, dealer._id);

    const res = await renewDeviceLicense(newLic.licenseKey, device);
    expect(res.ok).toBe(true);

    const freshNew = await License.findById(newLic._id);
    // New window starts at old expiry → ~40 days out, not 30 from now.
    const daysOut = (new Date(freshNew!.expiresAt!).getTime() - Date.now()) / 86400000;
    expect(daysOut).toBeGreaterThan(35);
    expect(String(freshNew!.renewedFromLicenseId)).toBe(String(oldLic._id));

    const freshOld = await License.findById(oldLic._id);
    expect(freshOld!.status).toBe('expired');

    const freshDevice = await Device.findById(device._id);
    expect(String(freshDevice!.licenseId)).toBe(String(newLic._id));
  });
});

describe('license.service — sweepExpiredLicenses', () => {
  it('deactivates the bound device only while it still points at that license', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const product = await makeProduct({ mode: 'cloud' });

    // Device A: still bound to the expired license → must be deactivated.
    const licA = await makeLicense(product, dealer._id, {
      status: 'active',
      graceEndsAt: new Date(Date.now() - 86400000),
    });
    const devA = await makeDevice({ mode: 'cloud', createdBy: dealer._id, licenseId: licA._id, activated: true });
    licA.boundDeviceId = devA._id;
    await licA.save();

    // Device B: license expired but device re-claimed a NEW license → safe.
    const licB = await makeLicense(product, dealer._id, {
      status: 'active',
      graceEndsAt: new Date(Date.now() - 86400000),
    });
    const licB2 = await makeLicense(product, dealer._id, { status: 'active' });
    const devB = await makeDevice({ mode: 'cloud', createdBy: dealer._id, licenseId: licB2._id, activated: true });
    licB.boundDeviceId = devB._id; // stale pointer — simulates pre-fix state
    licB2.boundDeviceId = devB._id;
    await licB.save();
    await licB2.save();

    const count = await sweepExpiredLicenses();
    expect(count).toBe(2);

    const freshA = await Device.findById(devA._id);
    expect(freshA!.activated).toBe(false);
    expect(freshA!.deactivatedReason).toBe('expired');

    const freshB = await Device.findById(devB._id);
    expect(freshB!.activated).toBe(true); // NOT deactivated by stale license
  });
});

describe('license.service — grantModeLicenses + releaseMismatchedLicense', () => {
  it('creates the FREE-<MODE> product and N grant licenses', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const res = await grantModeLicenses(dealer._id, 'lan', 3);
    expect(res.ok).toBe(true);
    expect(res.created).toBe(3);

    const product = await Product.findOne({ sku: 'FREE-LAN' });
    expect(product).toBeTruthy();
    expect(product!.mode).toBe('lan');
    expect(product!.mrp).toBe(0);

    const count = await License.countDocuments({
      ownerId: dealer._id,
      productSku: 'FREE-LAN',
      licenseSource: 'grant',
      status: 'unused',
    });
    expect(count).toBe(3);
  });

  it('releases a bound license when the device mode no longer matches', async () => {
    const { user: dealer } = await createUser({ role: 'dealer' });
    const cloudProduct = await makeProduct({ mode: 'cloud' });
    const lic = await makeLicense(cloudProduct, dealer._id, { status: 'active' });
    const device = await makeDevice({
      mode: 'usb', // switched away from cloud
      createdBy: dealer._id,
      licenseId: lic._id,
      licenseSource: 'purchased',
      activated: true,
    });
    lic.boundDeviceId = device._id;
    await lic.save();

    const released = await releaseMismatchedLicense(device);
    expect(released).toBe(true);

    const freshLic = await License.findById(lic._id);
    expect(freshLic!.status).toBe('unused');
    expect(freshLic!.boundDeviceId).toBeUndefined();

    const freshDevice = await Device.findById(device._id);
    expect(freshDevice!.licenseId).toBeUndefined();
    expect(freshDevice!.activated).toBe(false);
    expect(freshDevice!.deactivatedReason).toBe('expired');
  });
});

describe('Devices API — license-mandatory activation', () => {
  it('rejects activated:true without a license key', async () => {
    const { user: admin, password } = await createUser({ role: 'admin' });
    const token = await loginAs(admin.email, password);
    const res = await api().post('/api/devices')
      .set(authHeader(token))
      .send({ deviceId: 'dev-nolic', name: 'No License TV', mode: 'cloud', activated: true });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/license/i);
  });

  it('creates + activates a device when a valid licenseKey is supplied', async () => {
    const { user: admin, password } = await createUser({ role: 'admin' });
    const product = await makeProduct({ mode: 'cloud' });
    const lic = await makeLicense(product, admin._id);
    const token = await loginAs(admin.email, password);
    const res = await api().post('/api/devices')
      .set(authHeader(token))
      .send({ deviceId: 'dev-withlic', name: 'Licensed TV', mode: 'cloud', licenseKey: lic.licenseKey });
    expect(res.status).toBe(201);
    expect(res.body.device.activated).toBe(true);
    expect(res.body.device.licenseId).toBeTruthy();
    expect(res.body.licenseError).toBeUndefined();
  });

  it('rejects re-activation of a device without a bound license', async () => {
    const { user: admin, password } = await createUser({ role: 'admin' });
    await Device.create({ deviceId: 'dev-off', name: 'Off TV', mode: 'cloud', activated: false });
    const token = await loginAs(admin.email, password);
    const res = await api().put('/api/devices/dev-off')
      .set(authHeader(token))
      .send({ activated: true });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/license/i);
  });
});
