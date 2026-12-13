import { confirmPaymentFromBank } from "@/lib/payment-server";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ orderId: string }> }) {
  return confirmPaymentFromBank(request, (await context.params).orderId);
}
