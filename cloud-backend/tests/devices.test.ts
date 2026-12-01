import { api, createUser, loginAs, authHeader } from './helpers';
import Device from '../src/models/Device';

describe('Devices API — ownership scoping', () => {
  it('admin sees all devices', async () => {
    const { user: admin, password: adminPass } = await createUser({ role: 'admin' });
    const { user: owner } = await createUser();
    await Device.create([
      { deviceId: 'dev-a1', name: 'TV A1', assignedUserId: owner._id },
      { deviceId: 'dev-b1', name: 'TV B1' },
    ]);
    const token = await loginAs(admin.email, adminPass);
    const res = await api().get('/api/devices').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
  });

  it('regular user sees only assigned devices', async () => {
    const { user: owner, password } = await createUser();
    const { user: other } = await createUser();
    await Device.create([
      { deviceId: 'dev-own1', name: 'Mine', assignedUserId: owner._id },
      { deviceId: 'dev-other1', name: 'Theirs', assignedUserId: other._id },
    ]);
    const token = await loginAs(owner.email, password);
    const res = await api().get('/api/devices').set(authHeader(token));
    expect(res.status).toBe(200);
    const ids = (res.body.data || []).map((d: any) => d.deviceId);
    expect(ids).toContain('dev-own1');
    expect(ids).not.toContain('dev-other1');
  });

  it('user cannot read another user\'s device detail', async () => {
    const { user: owner } = await createUser();
    const { user: attacker, password: attackerPass } = await createUser();
    await Device.create({ deviceId: 'dev-secret', name: 'Secret TV', assignedUserId: owner._id });
    const token = await loginAs(attacker.email, attackerPass);
    const res = await api().get('/api/devices/dev-secret').set(authHeader(token));
    expect([403, 404]).toContain(res.status);
  });

  it('owner can read own device detail', async () => {
    const { user: owner, password } = await createUser();
    await Device.create({ deviceId: 'dev-mine', name: 'My TV', assignedUserId: owner._id });
    const token = await loginAs(owner.email, password);
    const res = await api().get('/api/devices/dev-mine').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.deviceId || res.body.device?.deviceId).toBe('dev-mine');
  });
});

describe('Devices API — mode system', () => {
  it('admin can create a device with lan mode', async () => {
    const { user: admin, password } = await createUser({ role: 'admin' });
    const token = await loginAs(admin.email, password);
    const res = await api().post('/api/devices')
      .set(authHeader(token))
      .send({ deviceId: 'dev-lan1', name: 'LAN TV', mode: 'lan' });
    expect(res.status).toBe(201);
    expect(res.body.device.mode).toBe('lan');
    expect(res.body.device.currentMode).toBe('cloud');
  });

  it('rejects invalid mode on create', async () => {
    const { user: admin, password } = await createUser({ role: 'admin' });
    const token = await loginAs(admin.email, password);
    const res = await api().post('/api/devices')
      .set(authHeader(token))
      .send({ deviceId: 'dev-bad1', name: 'Bad', mode: 'invalid' });
    expect(res.status).toBe(400);
  });

  it('assigned user can toggle currentMode on multi-mode device', async () => {
    const { user: owner, password } = await createUser();
    await Device.create({
      deviceId: 'dev-multi1', name: 'Multi TV',
      assignedUserId: owner._id, mode: 'multi', currentMode: 'cloud',
    });
    const token = await loginAs(owner.email, password);
    const res = await api().patch('/api/devices/dev-multi1/mode')
      .set(authHeader(token))
      .send({ currentMode: 'lan' });
    expect(res.status).toBe(200);
    expect(res.body.currentMode).toBe('lan');
    expect(res.body.capabilities.lanPlayer).toBe(true);
    expect(res.body.capabilities.cloudPlayer).toBe(true);
  });

  it('user cannot toggle currentMode on non-multi device', async () => {
    const { user: owner, password } = await createUser();
    await Device.create({
      deviceId: 'dev-cloud1', name: 'Cloud TV',
      assignedUserId: owner._id, mode: 'cloud',
    });
    const token = await loginAs(owner.email, password);
    const res = await api().patch('/api/devices/dev-cloud1/mode')
      .set(authHeader(token))
      .send({ currentMode: 'lan' });
    expect(res.status).toBe(403);
  });

  it('user cannot change device mode (admin/dealer only)', async () => {
    const { user: owner, password } = await createUser();
    await Device.create({
      deviceId: 'dev-nomode', name: 'Locked TV',
      assignedUserId: owner._id, mode: 'cloud',
    });
    const token = await loginAs(owner.email, password);
    const res = await api().patch('/api/devices/dev-nomode/mode')
      .set(authHeader(token))
      .send({ mode: 'multi' });
    expect(res.status).toBe(403);
  });

  it('user cannot toggle another user\'s device', async () => {
    const { user: owner } = await createUser();
    const { user: attacker, password } = await createUser();
    await Device.create({
      deviceId: 'dev-foreign', name: 'Foreign TV',
      assignedUserId: owner._id, mode: 'multi', currentMode: 'cloud',
    });
    const token = await loginAs(attacker.email, password);
    const res = await api().patch('/api/devices/dev-foreign/mode')
      .set(authHeader(token))
      .send({ currentMode: 'lan' });
    expect(res.status).toBe(403);
  });

  it('activation returns mode and capabilities', async () => {
    await Device.create({
      deviceId: 'dev-act1', name: 'Act TV', activated: true, mode: 'lan',
    });
    const res = await api().get('/api/devices/dev-act1/activation');
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('lan');
    expect(res.body.effectiveMode).toBe('lan');
    expect(res.body.capabilities.lanPlayer).toBe(true);
    expect(res.body.capabilities.cloudPlayer).toBe(false);
  });
});
