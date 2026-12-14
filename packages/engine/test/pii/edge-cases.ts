// Edge cases, written before the detectors they test.
//
// Each case is a short text with what should be pseudonymized marked (annotate.ts). A case with no
// mark says nothing in it should be. `dictionary` lists the terms a person would have imported
// from their CSV for that case.
//
// Some cases are here because they are hard, and a few of them are expected to fail: the point
// is to measure where the limits are, not to write only the cases that pass. `limit: true` marks
// one we know a rule-based detector gets wrong; it is reported in its own table and does not
// count towards the 99% gate on structured data.

import { mark as m } from './annotate.js'
import { ahv, formatAhv, uid, formatUid, iban, formatIban, card, formatCard, rng } from './synthetic.js'

const r = rng(20261214)
const AHV = ahv(r)
const AHV2 = ahv(r)
const UID = uid(r)
const IBAN_CH = iban(r, 'CH')
const IBAN_LI = iban(r, 'LI')
const IBAN_DE = iban(r, 'DE')
const CARD = card(r)

// A number that fails its check digit: the last digit moved by one.
const broken = (s: string): string => s.slice(0, -1) + String((Number(s.at(-1)) + 1) % 10)

export interface DictEntry {
  term: string
  category: string
  fuzzy?: boolean
}

export interface EdgeCase {
  name: string
  text: string
  dictionary?: DictEntry[]
  /** A case a rule-based detector is known to get wrong; reported, not gated. */
  limit?: boolean
}

export const EDGE_CASES: EdgeCase[] = [
  // ---------------------------------------------------------------- numbers split by spaces
  { name: 'AHV on the card', text: `AHV-Nr.: ${m('AHV', formatAhv(AHV, 'dotted'))}` },
  { name: 'AHV without dots', text: `Versichertennummer ${m('AHV', formatAhv(AHV, 'plain'))} bitte prüfen` },
  { name: 'AHV with spaces', text: `numero AVS ${m('AHV', formatAhv(AHV2, 'spaced'))}` },
  { name: 'AHV with a space before the last two', text: `AHV ${m('AHV', formatAhv(AHV2, 'dotted-spaced-end'))}` },
  { name: 'AHV that fails its check digit', text: `AHV-Nr. ${formatAhv(broken(AHV), 'dotted')} (Tippfehler)` },
  { name: 'order number that starts with 756', text: `Bestellung 7561234 vom 12.03.` },
  { name: 'IBAN in groups', text: `IBAN ${m('IBAN', formatIban(IBAN_CH, 'grouped'))}` },
  { name: 'IBAN compact', text: `Konto: ${m('IBAN', IBAN_CH)}.` },
  { name: 'IBAN with no-break spaces from a PDF', text: `IBAN: ${m('IBAN', formatIban(IBAN_LI, 'nbsp'))}` },
  {
    name: 'IBAN broken over two lines',
    text: `Bitte überweisen auf ${m('IBAN', formatIban(IBAN_DE, 'grouped').replace(/ (\d{4} \d{2})$/, '\n$1'))}`,
    limit: true,
  },
  { name: 'card in groups', text: `Karte ${m('CARD', formatCard(CARD, 'grouped'))} läuft ab` },
  { name: 'card with dashes', text: `carta ${m('CARD', formatCard(CARD, 'dashed'))}` },
  { name: 'card that fails Luhn', text: `card ${formatCard(broken(CARD), 'grouped')}` },
  { name: 'UID with MWST', text: `${m('UID', formatUid(UID, 'mwst').replace(/ MWST$/, ''))} MWST` },
  { name: 'UID compact', text: `UID ${m('UID', formatUid(UID, 'compact'))}` },
  { name: 'UID with spaces', text: `IDI ${m('UID', formatUid(UID, 'spaced'))}` },
  { name: 'the UID from the examples, which fails its check', text: `z.B. CHE-123.456.789` },

  // ---------------------------------------------------------------- phone numbers
  { name: 'Swiss mobile, international', text: `Natel ${m('PHONE', '+41 79 412 33 18')}` },
  { name: 'Swiss mobile, national', text: `erreichbar unter ${m('PHONE', '079 412 33 18')}` },
  { name: 'Swiss landline with (0)', text: `Tel. ${m('PHONE', '+41 (0)44 268 11 90')}` },
  { name: 'Swiss number with a slash', text: `Telefon ${m('PHONE', '044/268 11 90')}` },
  { name: 'Swiss number with dots', text: `tel. ${m('PHONE', '091 923.45.67')}` },
  { name: 'Swiss business card T and M', text: `T ${m('PHONE', '+41 44 268 11 90')}\nM ${m('PHONE', '+41 78 610 22 05')}` },
  { name: 'Swiss number with 0041', text: `Rückruf an ${m('PHONE', '0041 79 412 33 18')}` },
  { name: 'Liechtenstein', text: `Tel. ${m('PHONE', '+423 232 18 40')}` },
  { name: 'German mobile', text: `Handy ${m('PHONE', '0151 23456789')}` },
  { name: 'German landline with context', text: `Tel. ${m('PHONE', '030 12345678')}` },
  { name: 'German landline with (0)', text: `Fon ${m('PHONE', '+49 (0)89 1234567')}` },
  { name: 'Austrian mobile', text: `mobil ${m('PHONE', '0664 1234567')}` },
  { name: 'Austrian landline', text: `Tel ${m('PHONE', '+43 1 5134567')}` },
  { name: 'Italian mobile', text: `cell. ${m('PHONE', '+39 347 123 4567')}` },
  { name: 'ten digits starting with 0, no phone word', text: `Rechnung Nr. 0441234567 bezahlt` },
  { name: 'a date', text: `am 01.02.2024 um 12:30` },
  { name: 'an amount with spaces', text: `Betrag CHF 1 234 567.00` },
  { name: 'an amount with apostrophes', text: `Total CHF 12'450.00` },
  { name: 'a ticket number', text: `Ticket #4471-2209 erledigt` },

  // ---------------------------------------------------------------- IP, URL, host
  { name: 'public IPv4', text: `Login von ${m('IP', '203.0.113.42')} fehlgeschlagen` },
  { name: 'IPv6 compressed', text: `client ${m('IP', '2001:db8::8a2e:370:7334')} connected` },
  { name: 'private IPv4', text: `DB auf ${m('IP', '10.20.30.40')}:5432` },
  { name: 'a version with four parts', text: `Update auf Version 1.2.3.4 installiert` },
  { name: 'an OID', text: `OID 1.3.6.1.4.1.311 gefunden` },
  { name: 'a MAC address', text: `MAC 00:1A:2B:3C:4D:5E` },
  { name: 'a time', text: `Start 12:30:45, Ende 13:01:02` },
  { name: 'URL with a query', text: `siehe ${m('URL', 'https://kunden.example.com/ticket?id=4711')}` },
  { name: 'URL at the end of a sentence', text: `Details unter ${m('URL', 'https://www.example.org/agb')}.` },
  { name: 'URL in parentheses', text: `(Link: ${m('URL', 'https://example.net/x/y')})` },
  { name: 'URL starting with www', text: `vedi ${m('URL', 'www.example.net/supporto')} per dettagli` },
  { name: 'internal host', text: `Server ${m('HOST', 'srv-db01.firma.local')} antwortet nicht` },
  { name: 'internal host under .intern', text: `Freigabe auf ${m('HOST', 'fs01.muster.intern')}` },

  // ---------------------------------------------------------------- addresses
  { name: 'Swiss address on one line', text: `Lieferadresse: ${m('ADDRESS', 'Bahnhofstrasse 12, 8001 Zürich')}` },
  { name: 'Swiss address on two lines', text: `Muster AG\n${m('ADDRESS', 'Seefeldstrasse 5\n8008 Zürich')}` },
  { name: 'abbreviated street', text: `wohnt an der ${m('ADDRESS', 'Seestr. 3a')}` },
  { name: 'German spelling with ß', text: `Anschrift: ${m('ADDRESS', 'Hauptstraße 5')}` },
  { name: 'Italian street', text: `indirizzo ${m('ADDRESS', 'Via Nassa 5, 6900 Lugano')}` },
  { name: 'Italian street with a particle', text: `in ${m('ADDRESS', 'Piazza della Riforma 1')}` },
  { name: 'French street, number after', text: `adresse ${m('ADDRESS', 'Rue du Marché 10, 1204 Genève')}` },
  { name: 'CH- before the postcode', text: `${m('ADDRESS', 'Dorfstrasse 22, CH-7000 Chur')}` },
  { name: 'Liechtenstein address', text: `${m('ADDRESS', 'Landstrasse 22, 9490 Vaduz')}` },
  { name: 'P.O. box', text: `${m('ADDRESS', 'Postfach 1234, 8021 Zürich')}` },
  { name: 'a street with no number', text: `an der Bahnhofstrasse gibt es viele Läden` },
  { name: 'a postcode and town alone', text: `Treffen in 8001 Zürich` },
  { name: 'a street name followed by another number', text: `Die Hauptstrasse ist 3 Wochen gesperrt` },

  // ---------------------------------------------------------------- email
  { name: 'email in capitals', text: `Mail: ${m('EMAIL', 'ANNA.MEIER@EXAMPLE.COM')}` },
  { name: 'email in angle brackets', text: `From: Anna <${m('EMAIL', 'anna.meier@example.com')}>` },
  { name: 'email written out', text: `anna.meier [at] example.com`, limit: true },

  // ---------------------------------------------------------------- secrets
  { name: 'API key in an env line', text: `OPENAI_API_KEY=${m('SECRET', 'sk-proj-Tq8vX2mN4pL7rK9sW3eY6hJ1aB5cD0fG')}` },
  { name: 'GitHub token', text: `token: ${m('SECRET', 'ghp_aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3z00')}` },

  // ---------------------------------------------------------------- dictionary: names that are also words
  {
    name: 'a surname that is an Italian word',
    text: `Il signor ${m('TERM', 'Rossi')} ha chiamato, il vino rosso è arrivato`,
    dictionary: [{ term: 'Rossi', category: 'CUSTOMER', fuzzy: true }],
  },
  {
    name: 'a first name that is a German word',
    text: `Herr ${m('TERM', 'Frank')} meldet sich, frank und frei gesagt`,
    dictionary: [{ term: 'Frank', category: 'PERSON' }],
  },
  {
    name: 'a project name that is a flower',
    text: `Projekt ${m('TERM', 'Edelweiss')} startet; das Edelweiss blüht auf der Alp`,
    dictionary: [{ term: 'Edelweiss', category: 'PROJECT' }],
    limit: true,
  },
  {
    name: 'company name with the umlaut written out',
    text: `Offerte für ${m('TERM', 'Mueller Logistik AG')} und ${m('TERM', 'Müller Logistik AG')}`,
    dictionary: [{ term: 'Müller Logistik AG', category: 'CUSTOMER' }],
  },
  {
    name: 'company name with a typo',
    text: `Ticket von ${m('TERM', 'Bernasconi Costruzoni SA')}`,
    dictionary: [{ term: 'Bernasconi Costruzioni SA', category: 'CUSTOMER', fuzzy: true }],
  },
  {
    name: 'genitive s',
    text: `${m('TERM', 'Brunners')} Offerte liegt vor`,
    dictionary: [{ term: 'Brunner', category: 'CUSTOMER', fuzzy: true }],
  },
  {
    name: 'a near word with another first letter',
    text: `Der Geier kreist über dem Dorf`,
    dictionary: [{ term: 'Meier', category: 'CUSTOMER', fuzzy: true }],
  },
  {
    name: 'a short name is never matched loosely',
    text: `Herr ${m('TERM', 'Graf')} und der Gras`,
    dictionary: [{ term: 'Graf', category: 'PERSON', fuzzy: true }],
  },
  {
    name: 'a term in capitals',
    text: `RE: ANGEBOT ${m('TERM', 'KELLER TREUHAND')}`,
    dictionary: [{ term: 'Keller Treuhand', category: 'CUSTOMER' }],
  },

  // ---------------------------------------------------------------- languages mixed
  {
    name: 'German, Italian and English in one message',
    text:
      `Grüezi ${m('TERM', 'Bianchi')}, ti mando l'IBAN ${m('IBAN', formatIban(IBAN_CH, 'grouped'))} per la Rechnung. ` +
      `Call me at ${m('PHONE', '+41 79 412 33 18')} or write to ${m('EMAIL', 'reto.keller@example.com')}.`,
    dictionary: [{ term: 'Bianchi', category: 'CUSTOMER' }],
  },
]

/** Texts that are or are not marked confidential, for the classifier. */
export interface ClassCase {
  name: string
  text: string
  confidential: boolean
}

export const CLASS_CASES: ClassCase[] = [
  { name: 'German stamp', text: 'VERTRAULICH\n\nProtokoll der GL-Sitzung vom 3. März\n\nAnwesend: ...', confidential: true },
  { name: 'German, strict', text: 'Streng vertraulich – Lohnliste 2027', confidential: true },
  { name: 'internal use, German', text: 'Betriebshandbuch Kapitel 4\nNur für den internen Gebrauch\n\nSo wird der Server neu gestartet...', confidential: true },
  { name: 'Italian stamp', text: 'RISERVATO\nVerbale della riunione del consiglio', confidential: true },
  { name: 'Italian, internal use', text: 'Documento ad uso interno – procedura di chiusura mensile', confidential: true },
  { name: 'English stamp', text: 'CONFIDENTIAL\nBoard minutes, Q3', confidential: true },
  { name: 'English, internal only', text: 'For internal use only\n\nIncident report 2027-114', confidential: true },
  { name: 'French stamp', text: 'Strictement confidentiel\nContrat de travail', confidential: true },
  { name: 'NDA', text: 'Under NDA: the roadmap below is not public yet', confidential: true },
  { name: 'an email footer disclaimer', text: 'Hallo Reto, anbei die Offerte.\nGruss Anna\n\nDiese E-Mail kann vertrauliche Informationen enthalten. Falls Sie nicht der richtige Adressat sind...', confidential: false },
  { name: 'the word internal in passing', text: 'Bitte intern weiterleiten, danke!', confidential: false },
  { name: 'an internal server error', text: 'Error 500: internal server error at /api/orders', confidential: false },
  { name: 'a question about confidentiality', text: 'What does confidential computing mean?', confidential: false },
  { name: 'a recipe', text: 'Risotto: 300 g Reis, 1 Zwiebel, Bouillon, Parmesan', confidential: false },
  { name: 'Italian, riservato in passing', text: 'Ho riservato un tavolo per le 20', confidential: false },
]
