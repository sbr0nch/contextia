export type { Severity, Finding, RawMatch, Detector, Allowlist, Config } from './types.js'
export { detect, detectDetailed, MAX_INPUT } from './detect.js'
export type { DetectResult } from './detect.js'
export { redact } from './redact.js'
export type { RedactOptions } from './redact.js'
export { customFindings } from './custom.js'
export type { CustomRules } from './custom.js'
export { detectors, detectorsById, PERSONAL_DATA } from './detectors/index.js'
export { clusterOverlaps } from './redact.js'
export type { Cluster } from './redact.js'
export {
  fold,
  budgetFor,
  editDistance,
  compileDictionary,
  dictionaryMatches,
  dictionaryFindings,
  parseDictionaryCsv,
  cleanCategory,
  termKey,
  FUZZY_LIMIT,
  MAX_ENTRIES,
} from './dictionary.js'
export type { DictionaryEntry, CompiledDictionary } from './dictionary.js'
export { Pseudonymizer, categoryOf, identityOf, isPersonalCategory, pseudonymSpans, PLACEHOLDER } from './pseudonymize.js'
export type { PseudonymSpan, Replacement } from './pseudonymize.js'
export { classify, CONFIDENTIAL_TERMS, CONFIDENTIAL_THRESHOLD } from './classify.js'
export type { ConfidentialTerm, Classification } from './classify.js'
export { nameHints, hintEntries, linkNames, nameCategory, HINT_LIMIT } from './names.js'
export type { NameHint, NameHintOptions, HintReason } from './names.js'
