// Synthetic documents for the pseudonymization test set: support emails, tickets, logs, meeting
// minutes and payment requests in German, Italian and English, the kind of text people paste
// into an AI chat at work. Each template is filled from the seeded generators in synthetic.ts,
// so the set is large (every template, many times) and identical on every run.
//
// What should be pseudonymized is marked (annotate.ts). Two categories are marked although no
// structured detector finds them, so the table shows the gap instead of hiding it:
//   TERM  a customer, project or company in the person's own dictionary (DICTIONARY below);
//   NAME  a person's name that is not in it. Without a language model, a name nobody listed is
//         not recognised; its recall is expected to be zero.
// Numbers that look like personal data but are not (dates, amounts, ticket and order numbers,
// versions, times) are left in the texts unmarked, so false alarms show up in the precision.

import { mark as m } from './annotate.js'
import type { DictEntry } from './edge-cases.js'
import * as s from './synthetic.js'

type Rand = s.Rand
type Lang = 'de' | 'it' | 'en'

/** The person's own list, as it would come from their CSV. */
export const DICTIONARY: DictEntry[] = [
  { term: 'Brunner Logistik AG', category: 'CUSTOMER', fuzzy: true },
  { term: 'Farnetti Costruzioni SA', category: 'CUSTOMER', fuzzy: true },
  { term: 'Keller Treuhand', category: 'CUSTOMER', fuzzy: true },
  { term: 'Studio Galli', category: 'CUSTOMER' },
  { term: 'Projekt Alpstein', category: 'PROJECT' },
  { term: 'Progetto Ceresio', category: 'PROJECT' },
  { term: 'Helvetia Nova', category: 'PROJECT' },
  { term: 'Sabine Steiner', category: 'PERSON' },
  { term: 'Marco Bernasconi', category: 'PERSON' },
  { term: 'Urs Gerber', category: 'PERSON' },
]
const LISTED_PEOPLE = ['Sabine Steiner', 'Marco Bernasconi', 'Urs Gerber']
const CUSTOMERS = ['Brunner Logistik AG', 'Farnetti Costruzioni SA', 'Keller Treuhand', 'Studio Galli']
const PROJECTS = ['Projekt Alpstein', 'Progetto Ceresio', 'Helvetia Nova']

// A person: listed in the dictionary (TERM) or not (NAME).
function person(r: Rand): string {
  if (r() < 0.4) return m('TERM', s.pick(r, LISTED_PEOPLE))
  const name = `${s.pick(r, s.FIRST)} ${s.pick(r, s.LAST)}`
  // a random name can be one of the listed people: then it is in the list
  return m(LISTED_PEOPLE.includes(name) ? 'TERM' : 'NAME', name)
}
// A customer name, sometimes with the umlaut written out or a typo, as people type it.
function customer(r: Rand): string {
  const c = s.pick(r, CUSTOMERS)
  const x = r()
  if (x < 0.1 && c === 'Farnetti Costruzioni SA') return m('TERM', 'Farnetti Costruzoni SA')
  if (x < 0.2 && c === 'Keller Treuhand') return m('TERM', 'KELLER TREUHAND')
  return m('TERM', c)
}
const project = (r: Rand): string => m('TERM', s.pick(r, PROJECTS))

const phone = (r: Rand): string => m('PHONE', s.pick(r, [s.phoneCh, s.phoneCh, s.phoneCh, s.phoneLi, s.phoneDe, s.phoneAt, s.phoneIt])(r))
const ahvOf = (r: Rand): string => m('AHV', s.formatAhv(s.ahv(r), s.pick(r, s.AHV_STYLES)))
const uidOf = (r: Rand): string => m('UID', s.formatUid(s.uid(r), s.pick(r, ['official', 'compact', 'spaced'] as const)))
const ibanOf = (r: Rand): string => m('IBAN', s.formatIban(s.iban(r, s.pick(r, ['CH', 'CH', 'CH', 'LI', 'DE', 'AT', 'IT'] as const)), s.pick(r, s.IBAN_STYLES)))
const cardOf = (r: Rand): string => m('CARD', s.formatCard(s.card(r), s.pick(r, s.CARD_STYLES)))
const emailOf = (r: Rand): string => m('EMAIL', s.email(r))
const ipOf = (r: Rand): string => m('IP', r() < 0.3 ? s.ipv6(r) : r() < 0.5 ? s.privateIp(r) : s.ipv4(r))
const urlOf = (r: Rand): string => m('URL', s.url(r))
const hostOf = (r: Rand): string => m('HOST', s.host(r))
const addressOf = (r: Rand, lang: Lang): string => m('ADDRESS', s.address(r, lang))
const secretOf = (r: Rand): string => m('SECRET', s.secret(r))

// Things that look like data and are not.
const date = (r: Rand): string => `${1 + Math.floor(r() * 28)}.${1 + Math.floor(r() * 12)}.2027`
const amount = (r: Rand): string => s.pick(r, [`CHF ${1 + Math.floor(r() * 90)}'${s.digits(r, 3)}.${s.digits(r, 2)}`, `EUR ${Math.floor(r() * 9000)},${s.digits(r, 2)}`, `CHF ${Math.floor(r() * 900)}.–`])
const ticket = (r: Rand): string => s.pick(r, [`#${s.digits(r, 5)}`, `INC-${s.digits(r, 6)}`, `SR ${s.digits(r, 4)}-${s.digits(r, 4)}`, `Auftrag ${s.digits(r, 8)}`])
const version = (r: Rand): string => `${Math.floor(r() * 5)}.${Math.floor(r() * 20)}.${Math.floor(r() * 30)}`
const time = (r: Rand): string => `${String(7 + Math.floor(r() * 12)).padStart(2, '0')}:${s.digits(r, 1)}${s.digits(r, 1)}`

type Template = (r: Rand) => string

const DE: Template[] = [
  // support email
  (r) => `Betreff: Rückfrage zu Rechnung ${ticket(r)}

Grüezi Frau ${m('NAME', 'Muster')}

Ich habe Ihre Rechnung vom ${date(r)} über ${amount(r)} erhalten. Leider wurde sie zweimal von meiner Karte ${cardOf(r)} abgebucht.
Bitte erstatten Sie den Betrag auf mein Konto ${ibanOf(r)}.

Sie erreichen mich unter ${phone(r)} oder per Mail an ${emailOf(r)}.

Freundliche Grüsse
${person(r)}
${addressOf(r, 'de')}`,
  // HR form
  (r) => `Personalien neue Mitarbeiterin (Eintritt ${date(r)})

Name: ${person(r)}
AHV-Nr.: ${ahvOf(r)}
Adresse: ${addressOf(r, 'de')}
Mobile: ${phone(r)}
Lohnkonto: ${ibanOf(r)}
Abteilung: Finanzen, Kostenstelle 4410`,
  // ticket with a log
  (r) => `Ticket ${ticket(r)} – VPN-Verbindung bricht ab

Kunde: ${customer(r)}
Melder: ${person(r)}, ${phone(r)}

Log ab ${time(r)}:
${time(r)} auth ok user=${emailOf(r)} src=${ipOf(r)}
${time(r)} tunnel up to ${hostOf(r)} (client ${version(r)})
${time(r)} DNS lookup failed for ${hostOf(r)}
${time(r)} disconnect src=${ipOf(r)} reason=timeout

Bitte prüfen, ob das Zertifikat auf ${urlOf(r)} noch gültig ist.`,
  // meeting minutes
  (r) => `Protokoll Steuerungsausschuss ${project(r)}, ${date(r)}

Anwesend: ${person(r)}, ${person(r)}, ${person(r)}
Entschuldigt: ${person(r)}

1. Budget: aktuell ${amount(r)}, Prognose ${amount(r)}.
2. Lieferant ${customer(r)} (${uidOf(r)}) liefert in KW 12.
3. Offene Punkte: Zugriff auf ${hostOf(r)} für das Team, Ticket ${ticket(r)}.
Nächste Sitzung am ${date(r)} um ${time(r)} Uhr.`,
  // a config pasted for help
  (r) => `Kannst du mir helfen? Der Deploy schlägt fehl:

DB_HOST=${hostOf(r)}
DB_USER=app
API_TOKEN=${secretOf(r)}
NOTIFY=${emailOf(r)}
WEBHOOK=${urlOf(r)}

Fehler: connection refused (${ipOf(r)}:5432), Version ${version(r)}`,
  // payment request
  (r) => `Zahlungsauftrag

Empfänger: ${customer(r)}, ${addressOf(r, 'de')}
UID: ${uidOf(r)}
IBAN: ${ibanOf(r)}
Betrag: ${amount(r)}, fällig am ${date(r)}
Referenz: ${s.digits(r, 2)} ${s.digits(r, 5)} ${s.digits(r, 5)} ${s.digits(r, 5)} ${s.digits(r, 5)} ${s.digits(r, 5)}
Rückfragen: ${person(r)}, ${phone(r)}`,
]

const IT: Template[] = [
  (r) => `Oggetto: Richiesta rimborso pratica ${ticket(r)}

Buongiorno,

il ${date(r)} ho pagato ${amount(r)} con la carta ${cardOf(r)}, ma il servizio non è stato erogato.
Vi chiedo il rimborso sul conto ${ibanOf(r)} intestato a ${person(r)}.

Per contatti: ${phone(r)}, ${emailOf(r)}
Indirizzo: ${addressOf(r, 'it')}

Cordiali saluti`,
  (r) => `Scheda nuovo collaboratore

Nome: ${person(r)}
Numero AVS: ${ahvOf(r)}
Domicilio: ${addressOf(r, 'it')}
Cellulare: ${phone(r)}
E-mail privata: ${emailOf(r)}
Conto salario: ${ibanOf(r)}`,
  (r) => `Ticket ${ticket(r)}: il gestionale non si avvia

Cliente: ${customer(r)} (IDI ${uidOf(r)})
Segnalato da ${person(r)} alle ${time(r)}

Estratto del log:
[${time(r)}] connessione a ${hostOf(r)} da ${ipOf(r)}
[${time(r)}] errore 503 su ${urlOf(r)}
[${time(r)}] utente ${emailOf(r)} disconnesso

Versione installata ${version(r)}.`,
  (r) => `Verbale riunione ${project(r)} del ${date(r)}

Presenti: ${person(r)}, ${person(r)}
Punti discussi:
- offerta di ${customer(r)} per ${amount(r)}
- il fornitore chiede di essere richiamato al ${phone(r)}
- documentazione su ${urlOf(r)}
Prossimo incontro: ${date(r)} ore ${time(r)}`,
  (r) => `Mi aiuti a capire questo errore?

export DATABASE_URL_HOST=${hostOf(r)}
export GITHUB_TOKEN=${secretOf(r)}
export ALERT_MAIL=${emailOf(r)}

Il server ${ipOf(r)} risponde con timeout dopo l'aggiornamento alla ${version(r)}.`,
]

const EN: Template[] = [
  (r) => `Subject: Refund for order ${ticket(r)}

Hi team,

On ${date(r)} I was charged ${amount(r)} twice on my card ${cardOf(r)}.
Please refund one payment to ${ibanOf(r)}.

You can reach me on ${phone(r)} or at ${emailOf(r)}.
Shipping address: ${addressOf(r, 'en')}

Best regards,
${person(r)}`,
  (r) => `Incident ${ticket(r)}: login failures

Reported by ${person(r)} (${emailOf(r)}) at ${time(r)}.
Customer: ${customer(r)}

Excerpt:
${time(r)} WARN failed login for ${emailOf(r)} from ${ipOf(r)}
${time(r)} WARN failed login for ${emailOf(r)} from ${ipOf(r)}
${time(r)} INFO lockout on ${hostOf(r)}
${time(r)} INFO status page ${urlOf(r)} updated

Build ${version(r)}, region eu-central-2.`,
  (r) => `Minutes – ${project(r)} weekly, ${date(r)}

Attendees: ${person(r)}, ${person(r)}, ${person(r)}
- Vendor ${customer(r)} (UID ${uidOf(r)}) confirmed delivery for week 14.
- ${person(r)} to call the landlord on ${phone(r)} about the office at ${addressOf(r, 'en')}.
- Budget unchanged at ${amount(r)}.`,
  (r) => `Why does this fail? My .env:

SLACK_BOT_TOKEN=${secretOf(r)}
SMTP_USER=${emailOf(r)}
INTERNAL_API=${urlOf(r)}
CACHE_HOST=${hostOf(r)}

The container on ${ipOf(r)} restarts every 5 minutes since ${version(r)}.`,
  (r) => `New starter form

Name: ${person(r)}
Social security (AHV): ${ahvOf(r)}
Home address: ${addressOf(r, 'en')}
Phone: ${phone(r)}
Salary account: ${ibanOf(r)}
Start date: ${date(r)}`,
]

export const TEMPLATES: Record<Lang, Template[]> = { de: DE, it: IT, en: EN }

/** Every template filled `copies` times, each with its own seed. */
export function corpus(copies: number): Array<{ lang: Lang; annotated: string }> {
  const out: Array<{ lang: Lang; annotated: string }> = []
  let seed = 1
  for (const lang of ['de', 'it', 'en'] as const) {
    for (const t of TEMPLATES[lang]) {
      for (let i = 0; i < copies; i++) out.push({ lang, annotated: t(s.rng(seed++)) })
    }
  }
  return out
}
