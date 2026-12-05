import { NextResponse } from 'next/server';

import ConnectDb from '@/db/connectDb';
import { authorizeCompanyRoute } from '@/lib/company-route-access';
import { previewNextInvoiceNumber } from '@/lib/invoice-number';
import { unexpectedErrorMessage } from "@/lib/i18n/server-messages";

/** Preview of the company's next invoice number (does not consume a number). */
export async function GET() {
  try {
    const auth = await authorizeCompanyRoute({ moduleKey: 'invoices', action: 'create' });
    if (!auth.success) return auth.response;

    await ConnectDb();

    const year = new Date().getFullYear();
    const invoiceNumber = await previewNextInvoiceNumber(auth.companyObjectId, year);

    return NextResponse.json({ invoiceNumber });
  } catch (error) {
    return NextResponse.json(
      { message: unexpectedErrorMessage(error, "Error generating next invoice number") },
      { status: 500 }
    );
  }
}
