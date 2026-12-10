import { useQuery } from '@tanstack/react-query';
import QRCode from 'react-qr-code';
import { Landmark, Smartphone, FileText } from 'lucide-react';
import { configAPI } from '../services/api';

/**
 * Payment details box — UPI QR (auto-generated from the configured UPI ID),
 * payee name, bank details and instructions. All values come from
 * GlobalConfig via GET /config/public, so admins can update them anytime
 * without a redeploy. Renders nothing when no payment info is configured.
 */
export function PaymentInfoBox({ compact = false }: { compact?: boolean }) {
  const { data } = useQuery({
    queryKey: ['public-config-payment'],
    queryFn: async () => (await configAPI.getConfig()).data,
    staleTime: 5 * 60 * 1000,
  });

  const upiId: string = data?.paymentUpiId || '';
  const payeeName: string = data?.paymentPayeeName || '';
  const bankDetails: string = data?.paymentBankDetails || '';
  const instructions: string = data?.paymentInstructions || '';

  if (!upiId && !bankDetails && !instructions) return null;

  const upiUri = upiId
    ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(payeeName || upiId)}&cu=INR`
    : '';

  return (
    <div className={`rounded-xl border border-emerald-200 bg-emerald-50/60 ${compact ? 'p-3' : 'p-4'}`}>
      <div className="flex items-center gap-2 mb-3">
        <Smartphone className="w-4 h-4 text-emerald-700" />
        <h3 className="text-sm font-semibold text-emerald-900">Pay via UPI / Bank Transfer</h3>
      </div>

      <div className={`flex flex-col ${upiUri ? 'sm:flex-row' : ''} gap-4`}>
        {upiUri && (
          <div className="flex flex-col items-center gap-2 shrink-0">
            <div className="bg-white p-2 rounded-lg border border-emerald-200">
              <QRCode value={upiUri} size={compact ? 96 : 128} />
            </div>
            <div className="text-center">
              {payeeName && <div className="text-xs font-semibold text-gray-800">{payeeName}</div>}
              <div className="text-[11px] text-gray-500 font-mono break-all">{upiId}</div>
            </div>
          </div>
        )}

        <div className="flex-1 space-y-3 min-w-0">
          {bankDetails && (
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 mb-1">
                <Landmark className="w-3.5 h-3.5" /> Bank Details
              </div>
              <pre className="text-xs text-gray-700 whitespace-pre-wrap font-sans leading-relaxed">{bankDetails}</pre>
            </div>
          )}
          {instructions && (
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 mb-1">
                <FileText className="w-3.5 h-3.5" /> How to pay
              </div>
              <pre className="text-xs text-gray-700 whitespace-pre-wrap font-sans leading-relaxed">{instructions}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default PaymentInfoBox;
