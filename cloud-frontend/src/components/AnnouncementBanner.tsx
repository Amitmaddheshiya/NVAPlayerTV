import { useQuery } from '@tanstack/react-query';
import { Megaphone } from 'lucide-react';
import { brandingAPI } from '../services/api';

const TYPE_STYLES: Record<string, string> = {
  info: 'bg-blue-50 border-blue-200 text-blue-800',
  warning: 'bg-amber-50 border-amber-200 text-amber-800',
  critical: 'bg-red-50 border-red-200 text-red-800',
};

/**
 * Global announcement banner — admin sets the text/type in
 * Admin → Config → Announcement Banner. Rendered at the top of every
 * CMS dashboard (admin/dealer/user layouts).
 */
export const AnnouncementBanner = () => {
  const { data } = useQuery({
    queryKey: ['branding-announcement'],
    queryFn: async () => (await brandingAPI.getBranding()).data,
    staleTime: 60_000,
    retry: 1,
  });

  const text = data?.announcementText?.trim();
  if (!text) return null;

  const type = data?.announcementType || 'info';
  return (
    <div className={`mx-2 sm:mx-3 mt-2 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs sm:text-sm ${TYPE_STYLES[type] || TYPE_STYLES.info}`}>
      <Megaphone className="w-4 h-4 flex-shrink-0" />
      <span className="font-medium">{text}</span>
    </div>
  );
};
