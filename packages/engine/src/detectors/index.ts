import type { Detector } from '../types.js'
import { awsAccessKeyId } from './aws-access-key-id.js'
import { awsSecretAccessKey } from './aws-secret-access-key.js'
import { gcpKey } from './gcp-key.js'
import { azureKey } from './azure-key.js'
import { githubToken } from './github-token.js'
import { anthropicKey } from './anthropic-key.js'
import { openaiKey } from './openai-key.js'
import { slackToken } from './slack-token.js'
import { stripeLiveKey } from './stripe-live-key.js'
import { privateKey } from './private-key.js'
import { envSecret } from './env-secret.js'
import { dbConnectionString } from './db-connection-string.js'
import { jwt } from './jwt.js'
import { genericHighEntropy } from './generic-high-entropy.js'
import { internalHostname } from './internal-hostname.js'
import { privateIp } from './private-ip.js'
import { email } from './email.js'
import { gitlabPat } from './gitlab-pat.js'
import { npmToken } from './npm-token.js'
import { sendgridKey } from './sendgrid-key.js'
import { twilioKey } from './twilio-key.js'
import { googleOauthSecret } from './google-oauth-secret.js'
import { shopifyToken } from './shopify-token.js'
import { huggingfaceToken } from './huggingface-token.js'
import { digitaloceanToken } from './digitalocean-token.js'
import { postmanKey } from './postman-key.js'
import { linearKey } from './linear-key.js'
import { squareToken } from './square-token.js'
import { stripeWebhookSecret } from './stripe-webhook-secret.js'
import { creditCard } from './credit-card.js'
import { iban } from './iban.js'
import { italyCodiceFiscale, italyIdCard, italyPartitaIva, italyPhone } from './italy.js'
import { europe } from './europe.js'
import { europeIds } from './europe-ids.js'
import { vendorNamed } from './vendor-named.js'
import { seedPhrase } from './seed-phrase.js'
import { sessionCookie } from './session-cookie.js'
import { usSsn } from './us-ssn.js'
import { indiaAadhaar } from './india-aadhaar.js'
import { secretAssignment } from './secret-assignment.js'
import { httpAuthHeader } from './http-auth-header.js'
import { base64Credentials } from './base64-credentials.js'
import { urlCredentialParam } from './url-credential-param.js'
import { passwordInText } from './password-in-text.js'
import { pgpPrivateKey, privateKeyPartial, puttyPrivateKey } from './key-blocks.js'
import { generated } from './generated.js'
import { swissAhv, swissUid, streetAddress } from './switzerland.js'
import { dachPhone } from './dach-phone.js'
import { url, ipAddress } from './network.js'

/** The active detector registry. Add new detectors here. */
export const detectors: Detector[] = [
  awsAccessKeyId,
  awsSecretAccessKey,
  gcpKey,
  azureKey,
  githubToken,
  anthropicKey,
  openaiKey,
  slackToken,
  stripeLiveKey,
  privateKey,
  envSecret,
  dbConnectionString,
  secretAssignment,
  httpAuthHeader,
  sessionCookie,
  base64Credentials,
  urlCredentialParam,
  passwordInText,
  pgpPrivateKey,
  privateKeyPartial,
  puttyPrivateKey,
  gitlabPat,
  npmToken,
  sendgridKey,
  twilioKey,
  googleOauthSecret,
  shopifyToken,
  huggingfaceToken,
  digitaloceanToken,
  postmanKey,
  linearKey,
  squareToken,
  stripeWebhookSecret,
  ...vendorNamed,
  seedPhrase,
  jwt,
  genericHighEntropy,
  internalHostname,
  privateIp,
  email,
  creditCard,
  iban,
  usSsn,
  indiaAadhaar,
  italyCodiceFiscale,
  italyPartitaIva,
  italyIdCard,
  italyPhone,
  swissAhv,
  swissUid,
  dachPhone,
  streetAddress,
  ipAddress,
  url,
  ...europe,
  ...europeIds,
  ...generated,
]

/** Lookup by id. */
export const detectorsById: ReadonlyMap<string, Detector> = new Map(
  detectors.map((d) => [d.id, d]),
)

/**
 * The personal-data detectors, for a "personal data" switch in one click: identity, tax and
 * social-security numbers, bank and card numbers, email addresses, phone numbers, street
 * addresses and public IP addresses. All of them are warnings and off by default.
 */
export const PERSONAL_DATA: readonly string[] = [
  'email',
  'phone_e164',
  'italy_phone',
  'dach_phone',
  'street_address',
  'ip_address',
  'swiss_ahv',
  'swiss_uid',
  'credit_card',
  'iban',
  'italy_codice_fiscale',
  'italy_partita_iva',
  'italy_id_card',
  'spain_dni',
  'france_nir',
  'germany_steuer_id',
  'germany_id_card',
  'austria_svnr',
  'netherlands_bsn',
  'belgium_rrn',
  'poland_pesel',
  'sweden_personnummer',
  'finland_hetu',
  'norway_fnr',
  'ireland_ppsn',
  'uk_nhs',
  'portugal_nif',
  'uk_nino',
  'us_ssn',
  'us_itin',
  'india_aadhaar',
  'india_pan',
]
