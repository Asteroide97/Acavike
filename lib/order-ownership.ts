import { checkoutSessionHash } from "@/lib/repositories/checkout";

export function ownsPurchase(order: { customerId: string; customer: { userId?: string | null }; checkoutRecord?: { sessionHash: string } | null }, user: { id: string; customer?: { id: string } | null } | null, sessionId?: string | null) {
  if (user) return order.customer.userId === user.id || order.customerId === user.customer?.id;
  return Boolean(!order.customer.userId && sessionId && order.checkoutRecord && order.checkoutRecord.sessionHash === checkoutSessionHash(sessionId));
}
