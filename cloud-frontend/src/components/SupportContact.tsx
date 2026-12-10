import { useQuery } from '@tanstack/react-query';
import { Phone, Mail, LifeBuoy } from 'lucide-react';
import { brandingAPI } from '../services/api';

interface SupportContactProps {
  /** Dark sidebar styling vs light card styling (login page). */
  dark?: boolean;
  /** Use the unauthenticated public branding endpoint (login page). */
  usePublic?: boolean;
}

/**
 * Global support contact — admin sets phone/email in Admin → Config.
 * Rendered in every CMS sidebar footer and on the login page so dealers
 * and users always have a call/mail escape hatch. Hidden when unset.
 */
export const SupportContact = ({ dark = false, usePublic = false }: SupportContactProps) => {
  const { data } = useQuery({
    queryKey: usePublic ? ['branding-support-public'] : ['branding-support'],
    queryFn: async () => (await (usePublic ? brandingAPI.getPublicBranding() : brandingAPI.getBranding())).data,
    staleTime: 60_000,
    retry: 1,
  });

  const phone = String(data?.supportPhone || '').trim();
  const email = String(data?.supportEmail || '').trim();
  if (!phone && !email) return null;

  const labelCls = dark ? 'text-gray-400' : 'text-gray-500';
  const linkCls = dark
    ? 'text-gray-200 hover:text-white'
    : 'text-blue-600 hover:text-blue-800';
  const iconCls = dark ? 'text-gray-400' : 'text-gray-400';

  return (
    <div className={dark ? 'mb-3 px-4' : 'mt-4 pt-4 border-t border-gray-200 text-center'}>
      <div className={`flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide ${labelCls}`}>
        <LifeBuoy className="w-3.5 h-3.5" />
        <span>Need help?</span>
      </div>
      <div className="mt-1.5 space-y-1">
        {phone && (
          <a
            href={`tel:${phone.replace(/[^+\d]/g, '')}`}
            className={`flex items-center gap-1.5 text-xs ${linkCls}`}
          >
            <Phone className={`w-3.5 h-3.5 ${iconCls}`} />
            <span className="truncate">{phone}</span>
          </a>
        )}
        {email && (
          <a
            href={`mailto:${email}`}
            className={`flex items-center gap-1.5 text-xs ${linkCls}`}
          >
            <Mail className={`w-3.5 h-3.5 ${iconCls}`} />
            <span className="truncate">{email}</span>
          </a>
        )}
      </div>
    </div>
  );
};
