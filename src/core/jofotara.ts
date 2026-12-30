/**
 * JoFotara, Jordan's national invoicing system: what an invoice looks like, how it is sent, and what the answers mean.
 * Written from the tax department's technical guide, version 1.5 (May 2026). An invoice is a UBL 2.1 document, sent as base64 inside JSON.
 */
import { AppError } from './base.ts'

export const ADDRESS = 'https://backend.jofotara.gov.jo/core/invoices/'
/** The sales tax rates JoFotara takes. */
export const RATES = [1, 2, 3, 4, 5, 7, 8, 10, 16]
/** From this amount in fils, an invoice paid in cash needs the buyer's name. */
export const NAME_FROM = 10_000_000

export interface Seller { taxpayer: 'income' | 'sales'; tax_number: string; legal_name: string; income_source: string }
export interface Doc {
  kind: 'invoice' | 'return'; number: string; uuid: string; counter: number; issue_date: string
  /** 0 for inside Jordan, then 1 paid or 2 owed, then 1 for income tax payers or 2 for sales tax payers. */
  type_name: string
  item: string; /** In fils, with any tax inside it. */ total_minor: number; tax_rate: number
  buyer_name: string | null; buyer_tax_number: string | null
  reason?: string | null; original?: { number: string; uuid: string; total_minor: number }
}

export const typeName = (taxpayer: Seller['taxpayer'], paid: boolean) => `0${paid ? 1 : 2}${taxpayer === 'income' ? 1 : 2}`

/** Splits a price into the part before tax and the tax, in millionths of a dinar so the two always add up. */
export function split(totalMinor: number, rate: number) {
  const total = totalMinor * 1000, net = Math.round((total * 100) / (100 + rate))
  return { total, net, tax: total - net }
}
const amount = (millionths: number) => `${Math.floor(millionths / 1e6)}.${String(millionths % 1e6).padStart(6, '0')}`
// Control characters are not allowed in XML at all, not even escaped.
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function invoiceXml(s: Seller, d: Doc) {
  const sales = d.type_name[2] === '2', back = d.kind === 'return'
  const { total, net, tax } = split(d.total_minor, sales ? d.tax_rate : 0)
  const jo = (tag: string, n: number) => `<cbc:${tag} currencyID="JO">${amount(n)}</cbc:${tag}>`
  const vat = '<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>', jordan = '<cac:Country><cbc:IdentificationCode>JO</cbc:IdentificationCode></cac:Country>'
  const none = (word: string) => `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReason>${word}</cbc:AllowanceChargeReason>${jo('Amount', 0)}</cac:AllowanceCharge>`
  // A return repeats the taxable amount, which a first invoice leaves out.
  const part = `<cac:TaxSubtotal>${back ? jo('TaxableAmount', net) : ''}${jo('TaxAmount', tax)}<cac:TaxCategory><cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5305">S</cbc:ID><cbc:Percent>${d.tax_rate.toFixed(2)}</cbc:Percent><cac:TaxScheme><cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5153">VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`
  const buyerNumber = esc(d.buyer_tax_number || '0'), reason = esc(d.reason ?? '')
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    // JoFotara refuses the document when this tag runs over more than one line.
    '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">',
    `<cbc:ProfileID>reporting:1.0</cbc:ProfileID><cbc:ID>${esc(d.number)}</cbc:ID><cbc:UUID>${d.uuid}</cbc:UUID><cbc:IssueDate>${d.issue_date}</cbc:IssueDate>`,
    `<cbc:InvoiceTypeCode name="${d.type_name}">${back ? 381 : 388}</cbc:InvoiceTypeCode>${back && !sales ? `<cbc:Note>${reason}</cbc:Note>` : ''}<cbc:DocumentCurrencyCode>JOD</cbc:DocumentCurrencyCode><cbc:TaxCurrencyCode>JOD</cbc:TaxCurrencyCode>`,
    back ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${esc(d.original!.number)}</cbc:ID><cbc:UUID>${d.original!.uuid}</cbc:UUID><cbc:DocumentDescription>${amount(d.original!.total_minor * 1000)}</cbc:DocumentDescription></cac:InvoiceDocumentReference></cac:BillingReference>` : '',
    `<cac:AdditionalDocumentReference><cbc:ID>ICV</cbc:ID><cbc:UUID>${d.counter}</cbc:UUID></cac:AdditionalDocumentReference>`,
    `<cac:AccountingSupplierParty><cac:Party><cac:PostalAddress>${jordan}</cac:PostalAddress><cac:PartyTaxScheme><cbc:CompanyID>${esc(s.tax_number)}</cbc:CompanyID>${vat}</cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>${esc(s.legal_name)}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>`,
    `<cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="TN">${buyerNumber}</cbc:ID></cac:PartyIdentification><cac:PostalAddress>${jordan}</cac:PostalAddress><cac:PartyTaxScheme>${d.buyer_tax_number ? `<cbc:CompanyID>${buyerNumber}</cbc:CompanyID>` : ''}${vat}</cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>${esc(d.buyer_name || 'عميل نقدي')}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>`,
    `<cac:SellerSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID>${esc(s.income_source)}</cbc:ID></cac:PartyIdentification></cac:Party></cac:SellerSupplierParty>`,
    back ? `<cac:PaymentMeans><cbc:PaymentMeansCode listID="UN/ECE 4461">10</cbc:PaymentMeansCode><cbc:InstructionNote>${reason}</cbc:InstructionNote></cac:PaymentMeans>` : '',
    none('discount'),
    sales ? `<cac:TaxTotal>${jo('TaxAmount', tax)}</cac:TaxTotal>` : '',
    `<cac:LegalMonetaryTotal>${jo('TaxExclusiveAmount', net)}${jo('TaxInclusiveAmount', total)}${jo('AllowanceTotalAmount', 0)}${jo('PayableAmount', total)}</cac:LegalMonetaryTotal>`,
    `<cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="PCE">1.000000</cbc:InvoicedQuantity>${jo('LineExtensionAmount', net)}`,
    sales ? `<cac:TaxTotal>${jo('TaxAmount', tax)}${jo('RoundingAmount', total)}${part}</cac:TaxTotal>` : '',
    `<cac:Item><cbc:Name>${esc(d.item)}</cbc:Name></cac:Item><cac:Price>${jo('PriceAmount', net)}${sales && back ? '<cbc:BaseQuantity unitCode="C62">1</cbc:BaseQuantity>' : ''}${none('DISCOUNT')}</cac:Price></cac:InvoiceLine>`,
    '</Invoice>',
  ].filter(Boolean).join('\n')
}

/** Catches typing mistakes before anything is sent. Digits typed in Arabic are fine. */
export function readSeller(f: Partial<Record<keyof Seller, string>>): Seller {
  const digits = (s = '') => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[\s-]/g, '')
  const tax_number = digits(f.tax_number), income_source = digits(f.income_source), legal_name = (f.legal_name ?? '').replace(/\s+/g, ' ').trim()
  if (f.taxpayer !== 'income' && f.taxpayer !== 'sales') throw new AppError('err_tax_kind')
  if (!/^\d{5,15}$/.test(tax_number)) throw new AppError('err_tax_number')
  if (!/^\d{1,15}$/.test(income_source)) throw new AppError('err_tax_source')
  if (legal_name.length < 2 || legal_name.length > 200) throw new AppError('err_tax_name')
  return { taxpayer: f.taxpayer, tax_number, legal_name, income_source }
}

export type Answer =
  | { is: 'accepted'; qr: string; raw: unknown }
  /** 'keys': nothing will get through until they are fixed. 'refused': this document is wrong. 'later': nobody knows yet, so the same document goes again. */
  | { is: 'keys' | 'refused' | 'later'; why: 'keys' | 'refused' | 'no_answer' | 'server'; detail: string }

/** The answer to believe is the status in the body and the QR code. A 200 alone does not mean the invoice was taken. */
export function readAnswer(status: number, body: string): Answer {
  let j: any
  try { j = JSON.parse(body) } catch { /* Error pages are not JSON. */ }
  const list = [j?.EINV_RESULTS?.ERRORS ?? []].flat() as { EINV_CODE?: string; EINV_MESSAGE?: string }[]
  const detail = (list.map((e) => [e?.EINV_CODE, e?.EINV_MESSAGE].filter(Boolean).join(': ')).filter(Boolean).join('\n') || `HTTP ${status}`).slice(0, 1000)
  const state = j?.EINV_STATUS
  if (state === 'SUBMITTED' || state === 'ALREADY_SUBMITTED') return j.EINV_QR ? { is: 'accepted', qr: String(j.EINV_QR), raw: j } : { is: 'later', why: 'no_answer', detail: `${state}, no QR` }
  if (status === 401 || status === 403) return { is: 'keys', why: 'keys', detail }
  if (state === 'NOT_SUBMITTED' || status === 400) return { is: 'refused', why: 'refused', detail }
  return { is: 'later', why: status === 500 ? 'server' : 'no_answer', detail }
}

export interface Keys { client_id: string; secret: string }
export type Send = (xml: string, keys: Keys) => Promise<Answer>
export const send = (call: typeof fetch = fetch): Send => async (xml, k) => {
  try {
    const r = await call(ADDRESS, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { 'Client-Id': k.client_id, 'Secret-Key': k.secret, 'content-type': 'application/json' },
      body: JSON.stringify({ invoice: Buffer.from(xml, 'utf8').toString('base64') }),
    })
    return readAnswer(r.status, await r.text())
  } catch (e) { return { is: 'later', why: 'no_answer', detail: (e as Error).name } }
}
/** Stands in for the tax department everywhere but the real site. Nothing leaves the computer. */
export const practice: Send = async (xml) => {
  const number = /<cbc:ID>([^<]*)</.exec(xml)?.[1]
  return { is: 'accepted', qr: `PRACTICE ${number}. Not a real tax invoice. فاتورة تجريبية`, raw: { practice: true } }
}
