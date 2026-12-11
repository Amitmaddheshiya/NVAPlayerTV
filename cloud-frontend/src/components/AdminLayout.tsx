import { useEffect, type ReactNode, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, Library, Monitor, Users, LogOut, Cog, Menu, X, Store, Package, ClipboardList, KeyRound, ScrollText } from 'lucide-react';
import { ToastProvider, useToast } from './ui/Toast';
import { authAPI } from '../services/api';
import { connectSocket } from '../services/socket';
import { BrandLogo } from './BrandLogo';
import { MadeInIndia } from './MadeInIndia';
import { AnnouncementBanner } from './AnnouncementBanner';
import { SupportContact } from './SupportContact';

/** Real-time admin alerts (suspicious dealer activity, fingerprint mismatch). */
const AdminAlertListener = () => {
  const { toast } = useToast();
  useEffect(() => {
    const sock = connectSocket();
    const handler = (alert: any) => {
      const message = alert?.message || alert?.title || 'Admin alert';
      if (alert?.severity === 'critical') toast('error', message);
      else toast('info', message);
    };
    sock.on('admin:alert', handler);
    return () => { sock.off('admin:alert', handler); };
  }, [toast]);
  return null;
};

interface AdminLayoutProps {
  children: ReactNode;
}

export const AdminLayout = ({ children }: AdminLayoutProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const menuItems = [
    { path: '/admin/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
    { path: '/admin/devices', icon: Monitor, label: 'Devices' },
    { path: '/admin/library', icon: Library, label: 'Media Library' },
    { path: '/admin/users', icon: Users, label: 'Users' },
    { path: '/admin/dealers', icon: Store, label: 'Dealers' },
    { path: '/admin/products', icon: Package, label: 'Products' },
    { path: '/admin/orders', icon: ClipboardList, label: 'Orders' },
    { path: '/admin/licenses', icon: KeyRound, label: 'Licenses' },
    { path: '/admin/audit-logs', icon: ScrollText, label: 'Audit Logs' },
    { path: '/admin/config', icon: Cog, label: 'Config' },
  ];

  const handleLogout = () => {
    authAPI.logout().catch(() => {});
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('session');
    localStorage.removeItem('lastActivity');
    navigate('/login');
  };

  const user = JSON.parse(localStorage.getItem('user') || '{}');

  return (
    <ToastProvider>
    <AdminAlertListener />
    <div className="min-h-screen bg-gray-100 flex flex-col">
      {/* Mobile Top Navbar */}
      <header className="lg:hidden bg-gray-900 text-white p-4 sticky top-0 z-50">
        <div className="flex items-center justify-between">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="p-2 hover:bg-gray-800 rounded-lg"
          >
            {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
          <h1 className="text-lg font-bold flex items-center gap-2">
            <BrandLogo fallback="Admin CMS" />
          </h1>
          <button
            onClick={handleLogout}
            className="p-2 hover:bg-gray-800 rounded-lg"
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
        
        {/* Mobile Menu Dropdown */}
        {mobileMenuOpen && (
          <nav className="mt-4 space-y-2 pb-4">
            {menuItems.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
              return (
                <button
                  key={item.path}
                  onClick={() => {
                    navigate(item.path);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <div className="px-4 pt-4 border-t border-gray-700 mt-4">
              <div className="text-sm text-gray-400 mb-2">Logged in as</div>
              <div className="text-sm font-medium mb-3">{user.email || 'Admin'}</div>
              <SupportContact dark usePublic={false} />
              <MadeInIndia dark className="justify-center" />
            </div>
          </nav>
        )}
      </header>

      <div className="flex flex-1">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-64 bg-gray-900 text-white flex-col fixed h-full">
          <div className="p-6 border-b border-gray-200" style={{ backgroundColor: '#c9c5c5' }}>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <BrandLogo fallback="Admin CMS" />
            </h1>
          </div>

          <nav className="flex-1 p-4 space-y-2">
            {menuItems.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
              return (
                <button
                  key={item.path}
                  onClick={() => navigate(item.path)}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : 'text-gray-300 hover:bg-gray-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-gray-700">
            <div className="mb-4 px-4">
              <div className="text-sm text-gray-400">Logged in as</div>
              <div className="text-sm font-medium">{user.email || 'Admin'}</div>
            </div>
            <SupportContact dark />
            <button
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-gray-300 hover:bg-gray-800 hover:text-white transition-colors"
            >
              <LogOut className="w-5 h-5" />
              <span>Logout</span>
            </button>
            <MadeInIndia dark className="justify-center mt-3" />
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 lg:ml-64">
          <AnnouncementBanner />
          {children}
        </main>
      </div>
    </div>
    </ToastProvider>
  );
};