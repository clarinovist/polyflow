'use client';

import { format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { getCompanyConfig, type CompanyConfig } from '@/lib/config/company';
import { terbilang } from '@/lib/utils/terbilang';
import { formatQuantityExact, sumQuantities } from '@/lib/utils/utils';
import { buildDotMatrixPrintCss } from '@/lib/printing/dot-matrix-print-css';
import { InvoiceStatus } from '@prisma/client';
import {
    invoiceSnapshotOrder,
    LEGACY_INVOICE_NOTICE,
} from '@/lib/finance/invoice-snapshot';

type InvoiceLineItem = {
    id?: string;
    quantity?: unknown;
    unitPrice?: unknown;
    subtotal?: unknown;
    enteredQuantity?: unknown;
    enteredUnit?: string | null;
    enteredUnitPrice?: unknown;
    productVariant?: {
        name?: string;
        primaryUnit?: string | null;
        salesUnit?: string | null;
        product?: { name?: string };
    };
};

interface InvoicePrintData {
    commercialSnapshot?: unknown;
    invoiceNumber: string;
    invoiceDate: Date;
    dueDate: Date | null;
    status: InvoiceStatus;
    totalAmount: number;
    paidAmount: number;
    creditedAmount?: number;
    priceAdjustmentAmount?: number;
    salesOrder?: {
        orderNumber: string;
        taxAmount?: unknown;
        discountAmount?: unknown;
        shippingCost?: unknown;
        customer?: {
            name: string;
            phone?: string | null;
            email?: string | null;
            billingAddress?: string | null;
            shippingAddress?: string | null;
            taxId?: string | null;
        } | null;
        items?: InvoiceLineItem[];
    } | null;
}

// Company config loaded from env vars — see src/lib/config/company.ts

function formatNumberWithDots(n: number): string {
    return n.toLocaleString('id-ID', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

function formatDate(date: Date): string {
    return format(date, 'dd MMM yyyy', { locale: idLocale });
}

interface InvoiceDotMatrixPrintProps {
    invoice: InvoicePrintData;
    invoiceId?: string;
    showButton?: boolean;
    previewMode?: boolean;
    companyConfig?: CompanyConfig;
}

export function InvoiceDotMatrixPrint({
    invoice,
    invoiceId,
    showButton = true,
    previewMode = false,
    companyConfig,
}: InvoiceDotMatrixPrintProps) {
    const COMPANY: CompanyConfig = companyConfig || getCompanyConfig();
    const so = invoiceSnapshotOrder(invoice.commercialSnapshot);
    const customer = so?.customer ?? invoice.salesOrder?.customer;
    const items = so?.items ?? [];
    const taxAmount = Number(so?.taxAmount || 0);
    const isPPN = taxAmount > 0;

    const subtotal = items.reduce(
        (sum, item) => sum + Number(item.subtotal || 0),
        0,
    );
    const quantityUnits = new Set(items.map(item => item.enteredUnit));
    const totalQty = quantityUnits.size <= 1
        ? sumQuantities(items.map(item => Number(item.enteredQuantity ?? item.quantity)))
        : null;
    const discountAmount = Number(so?.discountAmount || 0);
    const shippingCost = Number(so?.shippingCost || 0);
    const grandTotal = Number(invoice.totalAmount);
    // rawSubtotal = sebelum diskon & pajak (SUBTOTAL di invoice)
    // item.subtotal = subtotalAfterDiscount + taxAmount
    // rawSubtotal = subtotal + discountAmount - taxAmount
    const rawSubtotal = subtotal + discountAmount - taxAmount;
    // DPP = dasar pengenaan pajak = rawSubtotal - discountAmount = subtotal - taxAmount
    const dpp = subtotal - taxAmount;
    const sisaTagihan = grandTotal + Number(invoice.priceAdjustmentAmount ?? 0) - Number(invoice.paidAmount) - Number(invoice.creditedAmount ?? 0);

    const { paperSize } = COMPANY;

    if (!so)
        return (
            <div className="rounded-md border p-4 space-y-2">
                <p role="alert">{LEGACY_INVOICE_NOTICE}</p>
                <p>
                    Invoice {invoice.invoiceNumber} · Total tersimpan:{' '}
                    {formatNumberWithDots(grandTotal)}
                </p>
                <p>
                    Cetak rincian belum tersedia tanpa bukti historis. Jangan
                    memakai rincian SO saat ini sebagai pengganti.
                </p>
            </div>
        );

    const handlePrint = () => {
        window.print();
    };

    return (
        <>
            {showButton && !previewMode && (
                <div className="no-print p-4 bg-gray-50 border-b flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">
                        Preview cetak dot matrix — {invoice.invoiceNumber}
                    </span>
                    <div className="flex gap-2">
                        <button
                            onClick={handlePrint}
                            className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 font-medium"
                        >
                            🖨️ Cetak / Simpan PDF
                        </button>
                        {invoiceId && (
                            <a
                                href={`/api/print/invoice?id=${invoiceId}`}
                                className="px-4 py-2 bg-orange-600 text-white rounded hover:bg-orange-700 font-medium inline-flex items-center gap-1"
                            >
                                🖨️ ESC/P (Dot Matrix)
                            </a>
                        )}
                    </div>
                </div>
            )}

            <div className="print-page">
                {/* === HEADER === */}
                <div className="company-section">
                    {COMPANY.logoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                            src={COMPANY.logoUrl}
                            alt={COMPANY.name}
                            className="company-logo-img"
                        />
                    ) : (
                        <div className="company-logo">MJ</div>
                    )}
                    <div className="company-details">
                        <div className="company-name">{COMPANY.name}</div>
                        <div className="company-address">{COMPANY.address}</div>
                        <div className="company-contact">
                            Telp : {COMPANY.phone}
                        </div>
                        {COMPANY.whatsapp && (
                            <div className="company-contact">
                                Wa : {COMPANY.whatsapp}
                            </div>
                        )}
                        <div className="company-contact">
                            Email : {COMPANY.email}
                        </div>
                    </div>
                </div>
                {/* === INVOICE TITLE (centered) === */}
                <div className="title-section">INVOICE</div>

                {/* === CUSTOMER & INVOICE INFO (two columns) === */}
                <div className="customer-info-row">
                    <div className="customer-left">
                        <div className="customer-row">
                            <span className="customer-label">NO INVOICE :</span>
                            <span className="customer-value">
                                {invoice.invoiceNumber}
                            </span>
                        </div>
                        <div className="customer-row">
                            <span className="customer-label">
                                TGL INVOICE :
                            </span>
                            <span className="customer-value">
                                {formatDate(new Date(invoice.invoiceDate))}
                            </span>
                        </div>
                        <div className="customer-row">
                            <span className="customer-label">
                                TGL JATUH TEMPO :
                            </span>
                            <span className="customer-value">
                                {invoice.dueDate
                                    ? formatDate(new Date(invoice.dueDate))
                                    : '-'}
                            </span>
                        </div>
                    </div>
                    <div className="customer-right">
                        <div className="customer-row">
                            <span className="customer-label">
                                NAMA PELANGGAN :
                            </span>
                            <span className="customer-value">
                                {customer?.name || '-'}
                            </span>
                        </div>
                        <div className="customer-row">
                            <span className="customer-label">ALAMAT :</span>
                            <span className="customer-value">
                                {customer?.billingAddress || '-'}
                            </span>
                        </div>
                        <div className="customer-row">
                            <span className="customer-label">NPWP :</span>
                            <span className="customer-value">
                                {customer?.taxId || '-'}
                            </span>
                        </div>
                    </div>
                </div>

                {/* === ITEMS TABLE === */}
                <table className="items-table">
                    <thead>
                        <tr>
                            <th className="col-name">Nama Barang</th>
                            <th className="col-qty">Qty</th>
                            <th className="col-unit">Satuan</th>
                            <th className="col-price">Harga @</th>
                            <th className="col-disc">Diskon</th>
                            <th className="col-total">Jumlah (Rp)</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((item, idx) => {
                            const pv = item.productVariant;
                            const productName =
                                pv?.name || pv?.product?.name || '-';
                            const qty = Number(
                                item.enteredQuantity || item.quantity || 0,
                            );
                            const unit =
                                item.enteredUnit ||
                                pv?.salesUnit ||
                                pv?.primaryUnit ||
                                '';
                            const unitPrice = Number(
                                item.enteredUnitPrice || item.unitPrice || 0,
                            );
                            const lineTotal = Number(item.subtotal || 0);

                            return (
                                <tr key={item.id || idx}>
                                    <td className="col-name">{productName}</td>
                                    <td className="col-qty">{formatQuantityExact(qty)}</td>
                                    <td className="col-unit">{unit}</td>
                                    <td className="col-price">
                                        {formatNumberWithDots(unitPrice)}
                                    </td>
                                    <td className="col-disc">{item.discountPercent}%</td>
                                    <td className="col-total">
                                        {formatNumberWithDots(lineTotal)}
                                    </td>
                                </tr>
                            );
                        })}
                        {/* Empty rows to fill space like the screenshot */}
                        {items.length < 3 &&
                            Array.from({ length: 3 - items.length }).map(
                                (_, i) => (
                                    <tr
                                        key={`empty-${i}`}
                                        className="empty-row"
                                    >
                                        <td colSpan={6}>&nbsp;</td>
                                    </tr>
                                ),
                            )}
                    </tbody>
                    <tfoot>
                        <tr className="total-row">
                            <td colSpan={1} className="text-right">
                                TOTAL :
                            </td>
                            <td className="col-qty">
                                {totalQty === null ? '—' : formatQuantityExact(totalQty)}
                            </td>
                            <td colSpan={4}></td>
                        </tr>
                    </tfoot>
                </table>

                {/* === BOTTOM SECTION: Terbilang + Bank (left) | Summary + Signature (right) === */}
                <div className="bottom-section">
                    <div className="bottom-left">
                        <div className="terbilang-line">
                            Terbilang : {terbilang(grandTotal)}
                        </div>
                        <div className="bank-section">
                            <div className="keterangan-label">
                                KETERANGAN BANK :
                            </div>
                            <div className="bank-type-label">
                                {isPPN
                                    ? '(Penjualan PPN)'
                                    : '(Penjualan Non PPN)'}
                            </div>
                            <div className="bank-account">
                                A/N{' '}
                                {(isPPN
                                    ? COMPANY.bankAccountsPPN
                                    : COMPANY.bankAccountsNonPPN)[0]?.holder ||
                                    COMPANY.name}
                            </div>
                            {(isPPN
                                ? COMPANY.bankAccountsPPN
                                : COMPANY.bankAccountsNonPPN
                            ).map((acc) => (
                                <div key={acc.account} className="bank-account">
                                    {acc.bank} : {acc.account}
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="bottom-right">
                        <div className="financial-summary">
                            <div className="summary-row">
                                <span>SUBTOTAL :</span>
                                <span>{formatNumberWithDots(rawSubtotal)}</span>
                            </div>
                            {discountAmount > 0 && (
                                <div className="summary-row">
                                    <span>DISKON :</span>
                                    <span>
                                        -{formatNumberWithDots(discountAmount)}
                                    </span>
                                </div>
                            )}
                            {/* DPP hanya berlaku untuk transaksi PPN — di
                                invoice non-PPN nilainya sama dengan SUBTOTAL
                                (atau SUBTOTAL - DISKON), jadi barisnya cuma
                                mengesankan ada komponen pajak. */}
                            {isPPN && (
                                <div className="summary-row">
                                    <span>DPP :</span>
                                    <span>{formatNumberWithDots(dpp)}</span>
                                </div>
                            )}
                            {isPPN && (
                                <div className="summary-row">
                                    <span>DPP Nilai Lain :</span>
                                    <span>
                                        {formatNumberWithDots((dpp * 11) / 12)}
                                    </span>
                                </div>
                            )}
                            {taxAmount > 0 && (
                                <div className="summary-row">
                                    <span>PPN :</span>
                                    <span>
                                        {formatNumberWithDots(taxAmount)}
                                    </span>
                                </div>
                            )}
                            {shippingCost > 0 && (
                                <div className="summary-row">
                                    <span>ONGKOS KIRIM :</span>
                                    <span>
                                        {formatNumberWithDots(shippingCost)}
                                    </span>
                                </div>
                            )}
                            <div className="summary-row bold">
                                <span>TOTAL :</span>
                                <span>{formatNumberWithDots(grandTotal)}</span>
                            </div>
                            {Number(invoice.priceAdjustmentAmount ?? 0) !== 0 && <div className="summary-row"><span>PENYESUAIAN HARGA :</span><span>{formatNumberWithDots(Number(invoice.priceAdjustmentAmount))}</span></div>}
                            {Number(invoice.paidAmount) > 0 && <div className="summary-row"><span>PEMBAYARAN :</span><span>{formatNumberWithDots(Number(invoice.paidAmount))}</span></div>}
                            {Number(invoice.creditedAmount ?? 0) > 0 && <div className="summary-row"><span>KREDIT RETUR :</span><span>{formatNumberWithDots(Number(invoice.creditedAmount))}</span></div>}
                            <div className="summary-row bold">
                                <span>SISA TAGIHAN :</span>
                                <span className="highlight">
                                    {formatNumberWithDots(sisaTagihan)}
                                </span>
                            </div>
                        </div>
                        <div className="footer-right">
                            <div className="hormat-text">Hormat kami,</div>
                            <div className="signature-space"></div>
                            <div className="signer-name">
                                ( {COMPANY.signerName} )
                            </div>
                        </div>
                    </div>
                </div>

                {/* === NOTE === */}
                <div className="invoice-note">NOTE :{COMPANY.footerNote}</div>
            </div>

            <style>{`
        .print-page {
          font-family: 'Courier New', 'Consolas', 'Lucida Console', monospace;
          font-size: 12px;
          line-height: 1.4;
          width: 100%;
          max-width: ${paperSize.widthCm}cm;
          min-height: ${paperSize.heightCm}cm;
          margin: 0 auto;
          padding: ${paperSize.marginMm}mm;
          color: #000;
          background: #fff;
          box-sizing: border-box;
        }

        /* === HEADER === */
        .invoice-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 10px;
          margin-bottom: 8px;
          border-bottom: 1.5px solid #000;
          padding-bottom: 8px;
          flex-wrap: wrap;
        }

        .company-section {
          display: flex;
          gap: 8px;
          align-items: flex-start;
        }

        .company-logo {
          font-size: 22px;
          font-weight: bold;
          font-family: 'Times New Roman', serif;
          color: #000;
          line-height: 1;
          border: 1.5px solid #000;
          padding: 3px 6px;
        }

        .company-logo-img {
          max-height: 45px;
          max-width: 55px;
          object-fit: contain;
        }

        .company-details {
          font-size: 11px;
          line-height: 1.4;
        }

        .company-name {
          font-size: 12px;
          font-weight: bold;
          margin-bottom: 2px;
        }

        .company-address {
          font-size: 10px;
          white-space: pre-line;
        }

        .company-contact {
          font-size: 10px;
        }

        .title-section {
          font-size: 16px;
          font-weight: bold;
          text-align: center;
          padding-top: 12px;
          letter-spacing: 2px;
        }

        .customer-name-section {
          text-align: right;
          font-size: 11px;
          line-height: 1.5;
        }

        .customer-info-section {
          font-size: 11px;
          line-height: 1.5;
          margin-bottom: 8px;
        }

        .customer-info-row {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 10px;
          margin-bottom: 8px;
        }

        .customer-left,
        .customer-right {
          flex: 1;
          min-width: 0;
          font-size: 11px;
          line-height: 1.5;
        }

        .customer-row {
          display: flex;
          gap: 6px;
          margin-bottom: 1px;
        }

        .customer-label {
          font-weight: bold;
          white-space: nowrap;
        }

        .customer-value {
          font-weight: 500;
          flex: 1;
          min-width: 0;
          overflow-wrap: anywhere;
          word-break: break-word;
          white-space: pre-line;
        }

        .bottom-section {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 10px;
          margin-top: 8px;
          font-size: 11px;
        }

        .bottom-left {
          flex: 1.2;
          min-width: 0;
          overflow-wrap: anywhere;
        }

        .bottom-right {
          flex: 1;
          min-width: 0;
        }

        /* === ITEMS TABLE === */
        .items-table {
          width: 100%;
          border-collapse: collapse;
          margin-bottom: 8px;
          font-size: 11px;
        }

        .items-table th,
        .items-table td {
          border: 1.5px solid #000;
          padding: 3px 5px;
        }

        .items-table th {
          font-weight: bold;
          text-align: center;
          border-bottom: 2px solid #000;
        }

        .items-table td {
          font-weight: 500;
        }

        .col-name {
          text-align: left;
          width: 35%;
        }

        .col-qty {
          text-align: center;
          width: 8%;
        }

        .col-unit {
          text-align: center;
          width: 12%;
        }

        .col-price {
          text-align: right;
          width: 15%;
        }

        .col-disc {
          text-align: right;
          width: 10%;
        }

        .col-total {
          text-align: right;
          width: 20%;
        }

        .items-table tfoot td {
          font-weight: bold;
          text-align: right;
        }

        .empty-row td {
          height: 14px;
        }

        /* === TERBILANG === */
        .terbilang-line {
          font-size: 11px;
          margin-bottom: 4px;
        }

        .financial-summary {
          font-size: 11px;
          text-align: right;
          margin-bottom: 8px;
        }

        .summary-row {
          display: flex;
          justify-content: space-between;
          padding: 0;
          line-height: 1.5;
          font-weight: 500;
        }

        .summary-row.bold {
          font-weight: bold;
        }

        .summary-row .highlight {
          font-weight: bold;
          font-size: 10px;
          border: 1px solid #000;
          padding: 0 3px;
        }

        /* === FOOTER === */
        .invoice-footer {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          margin-top: 8px;
          font-size: 11px;
        }

        .footer-left {
          border: 1.5px solid #000;
          padding: 5px;
        }

        .keterangan-label {
          font-weight: bold;
          margin-bottom: 2px;
        }

        .bank-type-label {
          margin-bottom: 3px;
          font-size: 10px;
        }

        .bank-account {
          margin-bottom: 0;
          line-height: 1.4;
          font-weight: 500;
        }

        .footer-spacer {
          /* Flex spacer */
          flex: 1;
        }

        .footer-right {
          text-align: right;
          padding-top: 6px;
        }

        .hormat-text {
          margin-bottom: 35px;
        }

        .signer-name {
          font-weight: 500;
        }

        /* === NOTE === */
        .invoice-note {
          margin-top: 6px;
          padding-top: 3px;
          border-top: 1.5px solid #000;
          font-size: 10px;
          font-weight: bold;
        }

        /*
         * Paper is only 13.97 cm high, so the screen spacing leaves no room
         * for the footer note once the table has 4+ rows. Tighter vertical
         * rhythm for print only keeps up to 6 items on a single page.
         */
        @media print {
          .print-page {
            line-height: 1.2;
          }
          .title-section {
            padding-top: 2px;
          }
          .invoice-header {
            margin-bottom: 4px;
            padding-bottom: 4px;
          }
          .customer-info-row {
            margin-bottom: 4px;
          }
          .items-table th,
          .items-table td {
            padding-top: 2px;
            padding-bottom: 2px;
          }
          .financial-summary {
            margin-bottom: 4px;
          }
          .summary-row {
            line-height: 1.3;
          }
          .bottom-section {
            margin-top: 4px;
          }
          .hormat-text {
            margin-bottom: 20px;
          }
          /* Never split the totals or the signature block across pages. */
          .financial-summary,
          .bottom-section,
          .invoice-note {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        }
      `}</style>
            {/* Print overrides must come after the screen stylesheet above. */}
            <style
                dangerouslySetInnerHTML={{
                    __html: buildDotMatrixPrintCss(paperSize),
                }}
            />
        </>
    );
}
