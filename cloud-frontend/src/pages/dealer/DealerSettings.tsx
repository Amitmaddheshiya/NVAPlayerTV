import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealerAPI, dealerLicenseAPI, userAPI } from '../../services/api';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Alert } from '../../components/ui/Alert';
import { Lock, Mail, Shield, Users, Monitor, FileText, Building } from 'lucide-react';
import { validatePassword, PASSWORD_REQUIREMENTS } from '../../utils/passwordPolicy';

const PASSWORD_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export const DealerSettings = () => {
  const queryClient = useQueryClient();
  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [pwdSaving, setPwdSaving] = useState(false);
  const [alertState, setAlertState] = useState<{ isOpen: boolean; title: string; message: string; type: 'success' | 'error' | 'warning' | 'info' }>({ isOpen: false, title: '', message: '', type: 'info' });

  const { data: me } = useQuery({
    queryKey: ['dealer-me'],
    queryFn: async () => (await userAPI.getMe()).data,
  });

  const { data: usage } = useQuery({
    queryKey: ['dealer-usage'],
    queryFn: async () => (await dealerAPI.getUsage()).data,
  });

  const { data: pendingOrders } = useQuery({
    queryKey: ['dealer-pending-orders-count'],
    queryFn: async () => (await dealerLicenseAPI.getOrders({ status: 'pending', limit: 1 })).data,
  });

  const passwordChangedAt = me?.passwordChangedAt ? new Date(me.passwordChangedAt) : null;
  const nextPasswordChangeAt = passwordChangedAt ? new Date(passwordChangedAt.getTime() + PASSWORD_COOLDOWN_MS) : null;
  const passwordLocked = !!nextPasswordChangeAt && nextPasswordChangeAt.getTime() > Date.now();

  useEffect(() => {
    if (me) {
      setBusinessName(me.businessName || '');
      setPhone(me.phone || '');
      setCity(me.city || '');
    }
  }, [me]);

  const handleSaveProfile = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await dealerAPI.updateProfile({ businessName, phone, city });
      setMessage('Profile updated');
      queryClient.invalidateQueries({ queryKey: ['dealer-me'] });
    } catch (e: any) {
      setError(e?.response?.data?.error || 'Failed to update profile');
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async () => {
    if (pwdForm.newPassword !== pwdForm.confirmPassword) {
      setAlertState({ isOpen: true, title: 'Password Mismatch', message: 'Passwords do not match', type: 'error' });
      return;
    }
    const passwordError = validatePassword(pwdForm.newPassword);
    if (passwordError) {
      setAlertState({ isOpen: true, title: 'Invalid Password', message: passwordError, type: 'error' });
      return;
    }
    setPwdSaving(true);
    try {
      await userAPI.changePassword(pwdForm.currentPassword, pwdForm.newPassword);
      setAlertState({ isOpen: true, title: 'Success', message: 'Password changed successfully', type: 'success' });
      setPwdForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      queryClient.invalidateQueries({ queryKey: ['dealer-me'] });
    } catch (e: any) {
      setAlertState({
        isOpen: true,
        title: 'Change Failed',
        message: e?.response?.data?.error || 'Failed to change password. Please try again.',
        type: 'error',
      });
    } finally {
      setPwdSaving(false);
    }
  };

  return (
    <>
    <div className="p-6 max-w-5xl">
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Settings</h1>

      {message && <div className="mb-4 p-3 bg-green-50 text-green-700 rounded-lg text-sm">{message}</div>}
      {error && <div className="mb-4 p-3 bg-red-50 text-red-700 rounded-lg text-sm">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card>
        <CardHeader><CardTitle>Profile</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Business Name</label>
            <input
              type="text"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Phone</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">City</label>
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <Button onClick={handleSaveProfile} disabled={saving}>
            {saving ? 'Saving...' : 'Save Profile'}
          </Button>
        </CardContent>
      </Card>

      {/* Account Overview */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building className="w-4 h-4" /> Account Overview
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex items-center gap-2"><Mail className="w-4 h-4 text-gray-500" /><span className="text-gray-600">Email:</span><span className="font-medium">{me?.email || '—'}</span></div>
          <div className="flex items-center gap-2"><Shield className="w-4 h-4 text-gray-500" /><span className="text-gray-600">Role:</span><span className="font-medium capitalize">{me?.role || '—'}</span></div>
          <div className="flex items-center gap-2"><Shield className="w-4 h-4 text-gray-500" /><span className="text-gray-600">Tier:</span><span className="font-medium capitalize">{me?.tier || 'standard'}</span></div>
          <div className="flex items-center gap-2"><Shield className="w-4 h-4 text-gray-500" /><span className="text-gray-600">Member since:</span><span className="font-medium">{me?.createdAt ? new Date(me.createdAt).toLocaleDateString() : '—'}</span></div>
        </CardContent>
      </Card>

      {/* Usage & Quota */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Shield className="w-4 h-4" /> Usage & Quota
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 mb-4">
            <div className="p-3 bg-blue-50 rounded-lg">
              <div className="flex items-center gap-1.5 text-xs text-blue-800 mb-1"><Users className="w-3.5 h-3.5" /> Customers</div>
              <div className="text-lg font-bold text-blue-700">{usage?.customers?.used ?? 0} / {usage?.customers?.limit ?? 0}</div>
            </div>
            <div className="p-3 bg-green-50 rounded-lg">
              <div className="flex items-center gap-1.5 text-xs text-green-800 mb-1"><Monitor className="w-3.5 h-3.5" /> Devices</div>
              <div className="text-lg font-bold text-green-700">{usage?.devices?.used ?? 0} / {(usage?.devices?.limit ?? 0) > 0 ? usage.devices.limit : '∞'}</div>
            </div>
          </div>
          {usage?.modes && usage.modes.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {usage.modes.map((m: any) => (
                <span key={m.mode} className="text-xs px-2 py-1 bg-gray-100 rounded-full text-gray-700">
                  {m.mode}: {m.used}/{m.limit > 0 ? m.limit : '∞'}
                </span>
              ))}
            </div>
          )}
          {(pendingOrders?.total ?? 0) > 0 && (
            <p className="text-xs text-amber-700 mt-3 flex items-center gap-1">
              <FileText className="w-3.5 h-3.5" /> {pendingOrders.total} pending order(s) — awaiting admin confirmation.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Change Password */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Lock className="w-4 h-4" /> Change Password
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {passwordLocked ? (
            <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded p-3">
              Password can be changed once every 7 days. Next change allowed on{' '}
              {nextPasswordChangeAt?.toLocaleDateString()}. Contact admin for an urgent reset.
            </p>
          ) : (
            <>
              <Input type="password" label="Current Password" value={pwdForm.currentPassword} onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })} placeholder="Enter current password" showPasswordToggle />
              <Input type="password" label="New Password" value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} placeholder={PASSWORD_REQUIREMENTS} showPasswordToggle />
              <Input type="password" label="Confirm New Password" value={pwdForm.confirmPassword} onChange={(e) => setPwdForm({ ...pwdForm, confirmPassword: e.target.value })} placeholder="Confirm new password" showPasswordToggle />
              <div className="flex justify-end">
                <Button onClick={handlePasswordChange} disabled={pwdSaving}>
                  <Lock className="w-4 h-4 mr-1" />{pwdSaving ? 'Changing...' : 'Change Password'}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
      </div>
    </div>

    <Alert
      isOpen={alertState.isOpen}
      onClose={() => setAlertState({ ...alertState, isOpen: false })}
      title={alertState.title}
      message={alertState.message}
      type={alertState.type}
    />
    </>
  );
};
