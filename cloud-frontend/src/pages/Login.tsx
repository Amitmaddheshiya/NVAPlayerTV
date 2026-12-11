import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authAPI } from '../services/api';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { areaHomePath, getUserArea } from '../utils/userArea';
import { BrandLogo } from '../components/BrandLogo';
import { MadeInIndia } from '../components/MadeInIndia';
import { SupportContact } from '../components/SupportContact';

export const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const response = await authAPI.login(email, password);
      localStorage.setItem('token', response.data.token);
      localStorage.setItem('user', JSON.stringify(response.data.user));
      // Session policy from backend (idle logout uses this; JWT expiry is enforced server-side)
      if (response.data.session) {
        localStorage.setItem('session', JSON.stringify(response.data.session));
      }
      // Redirect based on role / account area
      const userRole = response.data.user.role;
      if (userRole === 'admin') {
        navigate('/admin/dashboard');
      } else if (userRole === 'dealer') {
        navigate('/dealer/dashboard');
      } else {
        navigate(areaHomePath(getUserArea(response.data.user)));
      }
    } catch (err: any) {
      console.error('Login error:', err);
      setError(err.response?.data?.error || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-100">
      <MadeInIndia className="fixed bottom-4 left-1/2 -translate-x-1/2 z-10" />
      <Card className="w-full max-w-md mx-4">
        <CardHeader className="text-center border-blue-950 text-white rounded-t-lg bg-[#0a1a3f]">
          <div className="flex justify-center mb-3">
            <BrandLogo fallback="NVAPlayer Signage" textOnly />
          </div>
          <CardTitle className="text-white">NVAPlayer Signage Login</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              type="email"
              label="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Input
              type="password"
              label="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              showPasswordToggle
            />
            {error && (
              <div className="text-red-500 text-sm">{error}</div>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Logging in...' : 'Login'}
            </Button>
          </form>
          <SupportContact usePublic />
        </CardContent>
      </Card>
    </div>
  );
};
