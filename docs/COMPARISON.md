# Contextia, gitleaks and TruffleHog on the same text

A measurement, with what it can and cannot tell you. The corpus, the script and the way to run
it are in [`bench/`](../bench); anyone can repeat it and get the same numbers.

## The result

Ten runs (seeds 1 to 10), each with 122 secrets, 14 pieces of personal data and 41 harmless texts
that look like secrets. Every case is one file; a tool catches a case when it reports anything in
that file. Numbers are averages over the ten runs.

| | Cases | Contextia | Contextia, every detector | gitleaks 8.30.1 | TruffleHog 3.100.1, no verification |
|---|---:|---:|---:|---:|---:|
| Config files and code | 28 | 28 | 28 | 15.8 | 6 |
| Headers, links, webhooks | 16 | 16 | 16 | 8 | 4 |
| Connection strings | 7 | 7 | 7 | 1.8 | 3.9 |
| Vendor tokens | 59 | 57 | 58 | 34.7 | 24.9 |
| Key material | 8 | 7 | 7 | 4 | 2 |
| Password in a sentence | 4 | 4 | 4 | 0 | 0 |
| **Secrets caught** | **122** | **119** | **120** | **64.3** | **40.8** |
| Personal data | 14 | 0 | 12 | 0 | 0 |
| **False alarms**, of 41 harmless texts | | **1** | **20.9** | **1** | **0** |

"Contextia" is the default set of detectors, what the extension, the proxy and `contextia scan`
use out of the box. "Every detector" adds the ones that are off by default: personal data,
private IP addresses and internal host names, crypto addresses and the generic high-entropy
detector. The Contextia columns were measured with 2.8.0; gitleaks and TruffleHog on the same
corpus with the versions named.

## How to read it

**The corpus is ours.** We chose the 122 secrets and the shapes they come in: mostly values the
way a person pastes them into a chat, often with their name next to them (`DB_PASSWORD=...`,
`Authorization: Bearer ...`, "the password is ..."), sometimes bare. A corpus written by the
gitleaks or TruffleHog maintainers would choose differently and would favour their tools. Every
case is in [`bench/corpus.mjs`](../bench/corpus.mjs), with the reason for the hard ones.

**The tools are built for different jobs.** gitleaks and TruffleHog scan repositories, their
history and other large stores, where a rule that fires on a password in a YAML file would fire
on thousands of test fixtures. They keep false alarms low by asking for a vendor's own token
format. Contextia reads what a person is about to send to an AI, where the name next to a value
is most of the evidence. The table measures the second job, which is the one Contextia is for.

**TruffleHog ran without verification.** Its main strength is asking the vendor whether a key
works and telling live keys from dead ones. That was turned off (`--no-verification`), so no
generated key was sent anywhere. Some of its misses here are by design for a tool that verifies:
for example it did not report an AWS access key id on its own, without the secret that goes with
it. TruffleHog was run as a program only; its source was not read for this.

**Personal data is outside what the other two look for**, so that row is not a comparison. It is
there to show what Contextia's opt-in personal-data detectors catch in the same run.

**Forty-one harmless texts is a small sample.** Contextia's false alarms were also measured on
about 400 MB of third-party code before the 2.3.0 release (see [CHANGELOG.md](../CHANGELOG.md)).
This table only shows that the defaults stay quiet on the usual look-alikes: placeholders,
environment lookups, hashes, digests, ids, public keys and a masked key in an error message.

## What each tool missed

**Contextia, default** (3 of 122 in every run):

- Two vendor tokens pasted bare, whose shape is shared with other strings and which Contextia
  reports only when the vendor is named near them: an ElevenLabs key (`sk_` and 48 hex digits)
  and a Stripe test-mode key. With the name (`xi-api-key:`, `STRIPE_SECRET_KEY=`) both are
  caught.
- An Ethereum private key pasted bare: 64 hex digits, the same shape as a transaction hash. With
  "private key" next to it, it is caught.

Until 2.7.1 two more were missed: an Azure AD client secret pasted bare (its `Q~` shape is now
reported anywhere when the value is random) and a JWT on its own (its detector is now on by
default, and leaves out tokens that have expired, Supabase's public anon key and strings that
only look like a JWT).

One more kind of miss shows up across more seeds. Over 50 seeds there were four more: a Vercel
token twice, a key in a URL's `?api_key=` and a JavaScript `apiKey`, all random values that
happened to have no digit. Contextia does not report a named value with neither a digit nor
base64 padding, the trade it makes to stay quiet on words and identifiers (`password: required`).
That costs about one random 24-character value in seventy, fewer for longer ones.

**Contextia, false alarm**: a Stripe publishable key (`pk_live_...`). Stripe says these may be
public, in a web page's code. Contextia's Stripe detector reports them along with the live secret
keys; a publishable key in a prompt is harmless, so the warning is a false alarm.

**gitleaks** missed most values identified only by their name: `.env`, JSON, YAML, properties,
XML and HCL assignments, connection strings and their passwords, Basic auth, cookies, credentials
in URLs, passwords in a sentence. It also missed vendor tokens it has no rule for in this version
or whose rule wants a keyword nearby (DeepSeek, Cohere, LangSmith, Pinecone, Supabase, Vercel, Netlify, Heroku, Docker Hub, Doppler, Notion, Telegram, Discord and
others), a truncated PEM key, a PuTTY key file and a recovery phrase. Its one false alarm was
`Authorization: Bearer YOUR_TOKEN` in a documentation example.

**TruffleHog** without verification missed every value identified only by its name, three of the
seven connection strings (Redis without a user, SMTP, Azure Service Bus) and many vendor tokens
pasted bare. It reported nothing on the harmless texts.

## What the comparison changed in Contextia

Two misses it found were Contextia's and are fixed (in the next release):

- A Stripe test-mode key made of filler, `sk_test_` and a row of `x` in a `.env.example`,
  was reported. Filler is now left alone.
- About one WordPress salt in ten was missed: they are 64 random characters with punctuation,
  and one that starts with `[` or holds `%(` looked like a template. The eight WordPress key and
  salt names, with a 64-character value of mixed characters, are now always reported.

## What the comparison changed in the corpus

An earlier version of the corpus had mistakes that cost the other tools cases a real paste
would not: OpenAI keys without the `T3BlbkFJ` every real one carries, Hugging Face tokens with
digits, private keys made of random base64 that no parser accepts, Grafana and Mapbox tokens
without their base64 JSON. Fixing them raised gitleaks from about 59 secrets to 64 and
TruffleHog from 34 to 41. Private keys, the PuTTY file and the age identity are now real key
material, made from the seed ([`bench/keys.mjs`](../bench/keys.mjs)). The PGP block is still
random base64 inside the armour, and its row says so.

## Speed

Every tool on the same 3,232 files of real code (29.9 MB of JavaScript, TypeScript, JSON and
Markdown from this repository's `node_modules`), on one Linux machine with 4 cores, Node 24.
Medians of 6 runs, after one that is not counted:

| | Wall time | CPU time, every core |
|---|---:|---:|
| Contextia 2.5.0 | 3.7 s | 3.9 s |
| gitleaks 8.30.1 | 5.3 s | 20.5 s |
| TruffleHog 3.100.1, no verification | 1.6 s | 3.6 s |

Contextia scans on one core. gitleaks used all four, TruffleHog about two: TruffleHog finishes
first, and Contextia and TruffleHog spend about the same CPU time. gitleaks spends five times as
much.

What a person waits for is one prompt, checked in the page or by an agent's hook (default
detectors, median):

| Text | Time |
|---|---:|
| 2,000 characters | 0.21 ms |
| 10,000 characters | 0.69 ms |
| 100,000 characters | 6 ms |

A hook call takes about 60 ms in all, most of it starting Node.js ([AGENTS.md](AGENTS.md#speed)).

```bash
npm run bench:speed      # gitleaks and trufflehog on the PATH, or GITLEAKS and TRUFFLEHOG
```

## Use them together

gitleaks and TruffleHog are the better tools for a repository: they read the whole history,
TruffleHog can tell a live key from a dead one, and both cover vendors this corpus does not
include. Contextia's pre-commit hook and its GitHub Action check the files a change touches, not
the history. Contextia is built for the moment text leaves for an AI: the
chat box, the agent's request, the prompt.

## Run it

```bash
npm ci
npm run bench:compare -- --runs 10
```

gitleaks and trufflehog are found on the `PATH`, or set `GITLEAKS` and `TRUFFLEHOG` to their
paths; a tool that is missing is left out of the table. `--seed N` picks the first seed,
`--json file` writes the result case by case. Both tools run offline: gitleaks never calls out,
and TruffleHog is given `--no-verification`.
