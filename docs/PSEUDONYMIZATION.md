# Pseudonymization

Before a message goes to an AI chat, Contextia can replace the personal data in it with
placeholders that say what was there:

```
Grüezi, ich bin Anna Meier (anna.meier@example.com, 079 412 33 18).
Bitte die Rückerstattung auf CH93 0076 2011 6238 5295 7, Kunde Brunner Logistik AG.
```

becomes

```
Grüezi, ich bin Anna Meier ([EMAIL_1], [PHONE_1]).
Bitte die Rückerstattung auf [IBAN_1], Kunde [CUSTOMER_1].
```

The name "Anna Meier" is still there. That is on purpose, and it is the most important limit;
see [What it does not do](#what-it-does-not-do).

Everything happens in the browser (or in the local proxy). Nothing is sent anywhere to be
recognised, and there is no language model: the rules are written out in the code
(`packages/engine/src`) and can be read. To see with Wireshark that only the placeholders leave,
follow [VERIFY-WITH-WIRESHARK.md](VERIFY-WITH-WIRESHARK.md).

## What it replaces

| Placeholder | What | How it is recognised |
|---|---|---|
| `[EMAIL_n]` | e-mail addresses | the address format |
| `[PHONE_n]` | phone numbers from CH, LI, DE, AT and IT | the country code, the Swiss groups (079 412 33 18), a German or Austrian mobile prefix, or a word such as Tel., Natel, Handy next to it |
| `[IBAN_n]` | IBANs | the format and the mod-97 check |
| `[CARD_n]` | payment card numbers | the first digit and the Luhn check |
| `[AHV_n]` | Swiss AHV/AVS numbers | 756 and the EAN-13 check digit |
| `[UID_n]` | Swiss company numbers (CHE-…) | the mod-11 check digit |
| `[ADDRESS_n]` | street and house number, with the postcode and town that follow | street words (strasse, gasse, weg, Via, Rue…) and a number |
| `[IP_n]` | IP addresses | IPv4 and IPv6 formats; a version number or an OID is not one |
| `[URL_n]`, `[HOST_n]` | web addresses, internal host names (`.local`, `.corp`, `.intern`…) | the format |
| `[TAX_ID_n]`, `[VAT_ID_n]`, `[ID_NUMBER_n]` | Italian, Spanish, French, German, UK, US and Indian identity and tax numbers | each country's format and check |
| `[GITHUB_TOKEN_n]`, `[AWS_ACCESS_KEY_ID_n]`… | keys and tokens | the detector that found it |
| `[CUSTOMER_n]`, `[PROJECT_n]`… | names in your own list | the list, see below |

The same value gets the same placeholder for as long as the tab is open, also when it is
written differently: `+41 79 412 33 18` and `079 412 33 18` are both `[PHONE_1]`, an address in
capitals is the same address, and `MUELLER AG` is `Müller AG`. So the AI can still follow who
wrote to whom. Which value stands behind a placeholder is kept in the tab's memory only. It is
never stored and never sent, and it is gone when the tab is closed or reloaded.

Turn it on in the extension's settings: **Personal data** (under Detectors) for the personal
data, and **Numbered placeholders** (under Pseudonymization, on by default) for this form of
replacement; switched off, values are replaced with `⟨redacted:type⟩` as before. Web addresses,
internal host names and private IP addresses are three more detectors in the list, off by
default. Replacement happens when you press Redact, or by itself in Auto-redact mode.

## Your list of names

Customers, projects and people that no format can recognise go in a CSV file, imported under
**Pseudonymization → Import CSV**. The file is read in the browser and kept in its storage.

```
name;category;match
Brunner Logistik AG;CUSTOMER;fuzzy
Farnetti Costruzioni SA;CUSTOMER;fuzzy
Projekt Alpstein;PROJECT
Sabine Steiner;PERSON
```

- Commas, semicolons (what Excel writes in Switzerland and Germany) and tabs all work; a first
  line naming the columns is skipped.
- The category names the placeholder: `CUSTOMER` gives `[CUSTOMER_1]`. Without one, `TERM`.
- A name is found in any case and with its umlauts written either way: `Müller AG`,
  `MUELLER AG` and `Mueller-AG` are one.
- `fuzzy` also finds a typo, a missing letter or a genitive s: `Costruzoni`, `Brunners`. One
  letter may differ from six letters on, two from eleven; never in a word under five letters,
  and never the first letter, so `Meier` does not find `Geier`.
- A name written with a capital is only found with a capital, so `Frank` (a person) does not
  find "frank und frei".

An administrator can add names for everyone with the `dictionary` policy field
([DEPLOYMENT.md](DEPLOYMENT.md)), and the proxy reads the same file with
`contextia proxy --dictionary names.csv`.

## Texts that say they are confidential

With **Warn about confidential texts** on (off by default), a message that says it is
confidential is flagged: "Streng vertraulich", "Nur für den internen Gebrauch", "RISERVATO",
"Ad uso interno", "For internal use only", "Strictement confidentiel", and documents such as a
Betriebshandbuch or a Lohnliste. Each word has a weight, the text gets a score from 0 to 100, and
the warning comes from 50. The panel shows which words gave the score.

The words are weighed, not counted:

- a phrase that is only ever a marking ("streng vertraulich", "ad uso interno") is enough alone;
- an adjective ("vertraulich", "riservato", "confidential") only when it is written as a stamp:
  alone on its line, in capitals, or followed by a colon or a dash. In a sentence it is not
  ("Ho riservato un tavolo", the "vertrauliche Informationen" of an e-mail footer);
- "intern", "internal" alone weigh little ("internal server error");
- a word in a question ("What does confidential computing mean?") does not count.

In Warn and Auto-redact the message is flagged; in Block it is not sent until you allow it. There
is nothing in the marking to replace, so it has no Redact button. You can add words of your own
(a project, a system), and an administrator can add them for everyone. Attached files are
checked for values, not for markings.

## Before you send: what the AI gets, and changing it

The Contextia panel (the badge at the bottom right) shows what it found in the message:

- **Show what the AI gets**: the message as it will be sent after "Redact all", with the
  placeholders it will get. Looking hands nothing out: a value seen for the first time gets its
  number only when it is really replaced.
- **Something it missed**: select the name, right-click and choose **Contextia: replace with a
  placeholder**, then *A person*, *A company* or *Something else*. From then on the name is
  replaced like one in your list (`[PERSON_1]`, `[COMPANY_1]`, `[TERM_1]`), also written in
  capitals or with ue for ü, in this tab only. This is the way to deal with the names there is no
  model to recognise.
- **Something it should leave**: in Auto-redact the panel lists the placeholders in the message;
  **Put back** returns the value and lets it through in this tab, as "Allow once" does. In Warn
  and Block mode, "Allow once" does the same before anything is replaced. When an administrator
  takes the allow buttons away, Put back goes with them.

## The answer: getting the values back

The AI answers with the placeholders it was given ("Dear [PERSON_1], the refund goes to
[IBAN_1]"). With **Show and copy the real values** on (the default), the values come back on your
computer only:

- **Point at a placeholder** in the answer: a card shows what it stands for, with a Copy button.
  A key or a password is shown masked; Copy copies the real one.
- **Select and copy with Ctrl+C**: the clipboard gets the text with the values back, plain and
  formatted.
- **The site's own Copy button** copies what the AI wrote, with the placeholders. Paste it into
  the box in Contextia's toolbar popup to get the values back. The popup also lists the
  placeholders of the tab and has **Forget them now**.

The page keeps the placeholders, on purpose. Its scripts belong to the AI provider and can read
anything written into it, so a value put back into the page could still leave by another way. The
card is in a part of the page the site's scripts cannot reach.

Which value each placeholder stands for is kept in the tab's memory: never written to disk, never
sent, gone when the tab is closed or reloaded, or at once with Forget them now. It is not
encrypted, because it never touches the disk and a key would have to sit in the same memory.

## What it does not do

This is pseudonymization, not anonymization.

- **A name that is not in your list is not found.** There is no language model to recognise
  "Anna Meier" as a person. In the test set below, 466 names of people who are not in the list
  were all left in the text. Select one and right-click to have it replaced.
- **The words around a placeholder can still say who it is**: "the CEO of [CUSTOMER_1] in
  Lugano" names one person.
- **A value written in an unusual way is missed**: an IBAN broken over two lines, an e-mail
  written as `anna [at] example.com`.
- **A list made of ordinary words finds ordinary words**: a project called "Edelweiss" is also
  the flower at the start of a sentence.
- **Pseudonymized data is still personal data** under the Swiss FADP and the GDPR. It lowers what
  reaches the AI; it does not make the text anonymous.

## How well it works

`npm run bench:pii` runs the test set and prints these tables. Every text in it is made up: 640
support e-mails, tickets with logs, meeting minutes, forms and payment requests in German, Italian
and English (16 templates, filled 40 times each from seeded generators), with dates, amounts,
ticket numbers, versions and QR references in them that look like data and are not. What should
be replaced is marked in each text, and the replacements are compared with the marks.

- **Found**: a marked value is covered by a placeholder of the same kind.
- **Precision**: of the placeholders, how many replaced something that was meant to be replaced.
- **Exact span**: of the values found, how many were replaced exactly, nothing more.

| Kind | Marked | Found | Recall | Replaced | Precision | Exact span |
|---|---:|---:|---:|---:|---:|---:|
| AHV | 120 | 120 | 100.0% | 120 | 100.0% | 100.0% |
| UID | 160 | 160 | 100.0% | 160 | 100.0% | 100.0% |
| IBAN | 280 | 280 | 100.0% | 280 | 100.0% | 100.0% |
| CARD | 120 | 120 | 100.0% | 120 | 100.0% | 100.0% |
| PHONE | 400 | 400 | 100.0% | 400 | 100.0% | 100.0% |
| EMAIL | 480 | 480 | 100.0% | 480 | 100.0% | 100.0% |
| IP | 320 | 320 | 100.0% | 320 | 100.0% | 97.5% |
| URL | 240 | 240 | 100.0% | 240 | 100.0% | 100.0% |
| HOST | 320 | 320 | 100.0% | 320 | 100.0% | 100.0% |
| SECRET (keys) | 120 | 120 | 100.0% | 120 | 100.0% | 100.0% |
| ADDRESS | 320 | 320 | 100.0% | 320 | 100.0% | 100.0% |
| TERM (names in the list) | 734 | 734 | 100.0% | 734 | 100.0% | 100.0% |
| NAME (people not in the list) | 466 | 0 | 0.0% | 0 | – | – |

Read this for what it is. The generators and the detectors were written by the same person, so
the documents contain the formats the detectors know. 100% here means the listed ways of writing
each value are covered, not that every real text will be. The IP column's 97.5% exact spans are
compressed IPv6 addresses followed by a port (`2001:db8::1457:5432`), which cannot be told apart
from a longer address; the port is replaced with it.

The 77 edge cases (`packages/engine/test/pii/edge-cases.ts`) were written before the detectors
and are closer to a fair test: AHV numbers with and without dots, IBANs from a PDF with no-break
spaces, Swiss numbers written `+41 (0)44 …`, `044/268 11 90` and `091 923.45.67`, an invoice
number that looks like a phone number, a version that looks like an IP, a street name without a
number, surnames that are Italian words, names in capitals or with a typo, and a message in three
languages. 75 come out as expected; the two that do not are the known limits above (the IBAN on
two lines and "Edelweiss").

The confidentiality cases (15: stamps in four languages, and an e-mail footer, "internal server
error", a question, a recipe and "ho riservato un tavolo" that must not count) all come out as
expected.

The gate in the test suite: at least 99% found and 97% precision on every kind with a fixed
format, and every edge case that is not a known limit as expected.
