import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { CART_COOKIE } from "@/lib/constants";
import { DATABASE_ENABLED, DEMO_MODE } from "@/lib/config";
import { ownsPurchase } from "@/lib/order-ownership";
import { referenceObject } from "@/lib/sales";
import { readPrivateReceipt } from "@/lib/private-receipt-store";

export const dynamic="force-dynamic";
export async function GET(_request:Request,{params}:{params:Promise<{orderNumber:string}>}) {
  const notFound=()=>new Response("Comprobante no disponible.",{status:404,headers:{"Cache-Control":"private, no-store"}});
  if(DEMO_MODE || !DATABASE_ENABLED)return notFound();
  try {
    const user=await getCurrentUser();
    const {orderNumber}=await params;
    const order=await prisma.order.findUnique({where:{orderNumber},include:{customer:true,checkoutRecord:true,payment:true}});
    if(!order)return notFound();
    const admin=user && ["ADMIN","SUPERADMIN"].includes(user.role);
    if(!admin && !ownsPurchase(order,user,(await cookies()).get(CART_COOKIE)?.value))return notFound();
    const receipt=referenceObject(referenceObject(order.checkoutRecord?.snapshot).privateReceipt);
    if(typeof receipt.pathname!=="string" || typeof receipt.contentType!=="string")return notFound();
    const stream=await readPrivateReceipt(receipt.pathname);
    if(!stream)return notFound();
    return new Response(stream,{headers:{"Content-Type":receipt.contentType,"Content-Disposition":receipt.contentType==="application/pdf"?'attachment; filename="comprobante.pdf"':'inline; filename="comprobante"',"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"sandbox; default-src 'none'"}});
  } catch {return notFound();}
}
