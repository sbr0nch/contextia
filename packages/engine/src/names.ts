import { fold, compileDictionary, dictionaryMatches, termKey, type DictionaryEntry } from './dictionary.js'

// Names a person may want to replace, found by rules and never replaced on their own. The
// detectors find values with a fixed format; a name has none, and without a language model a
// name nobody listed is not found. These rules point at the places where a word is almost
// certainly a name, so the person can confirm it with one click:
//
//   title       after Herr, Frau, Monsieur, Madame, Signora, Sig., Dott., Mr, Mrs, Dr.
//   greeting    at the start of a line: "Liebe Anna,", "Ciao Marco!", "Dear Sabine,"
//   signature   the line after "Freundliche Grüsse", "Cordialement", "Cordiali saluti", "Best regards"
//   first name  a common first name followed by a capitalised word: "Anna Keller", "Luca Bernasconi"
//   surname     a capitalised word followed by a common surname: "Ilvy Meier"
//   legal form  the words before AG, SA, Sagl, Sàrl, GmbH, Srl, Ltd: "Brunner Logistik AG"
//   e-mail      "anna.keller@" and "Anna Keller" in the same text
//   label       "Von: Anna Keller", "Name: Keller", "Cognome: Rossi", "Anna Keller <anna@example.com>"
//
// These are the context rules the established rule-based de-identification tools use (MIT's deid,
// DEDUCE): a word is taken as a name because of what stands around it, then every other place the
// text writes it is found too.
//
// German writes every noun with a capital, so after Herr or Frau only the first word is taken
// unless the words before it are first names or the name clearly ends after it: "Herrn Müller
// Unterlagen schicken" suggests "Müller", not "Müller Unterlagen".
//
// Pure: no storage, no network. What is suggested is the caller's to show and the person's to
// accept; an accepted name becomes a dictionary entry (linkNames), matched like a name in their list.

/** Why a name was suggested. */
export type HintReason = 'title' | 'greeting' | 'signature' | 'first-name' | 'surname' | 'legal-form' | 'email' | 'label'

export interface NameHint {
  /** The name as the text first writes it in full: "Anna Keller". */
  term: string
  category: 'PERSON' | 'COMPANY'
  /**
   * Shorter ways the same text writes it: "Keller" after "Frau", "Anna" after "Liebe", "Brunner
   * Logistik" without its legal form. They get the name's placeholder.
   */
  variants: string[]
  /** Every place the name or a variant is written, in order. */
  spans: Array<{ start: number; end: number }>
  reason: HintReason
  /** The name folded: what the person's "not a name" is remembered by. */
  key: string
}

export interface NameHintOptions {
  /** Spans already found, by a detector or the person's list: a name that overlaps one is not suggested. */
  covered?: ReadonlyArray<{ start: number; end: number }>
  /** Keys (NameHint.key) the person said are not names. */
  ignore?: ReadonlySet<string>
}

// Past this many characters a text is not looked at for names: a paste that long is a file, not a letter.
export const HINT_LIMIT = 200_000

// A word, with an apostrophe or a hyphen inside it: D'Amico, Müller-Lüdenscheid, Jean-Pierre.
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu

interface Tok {
  start: number
  end: number
  word: string
  folded: string
}

// Common first names in Switzerland (German, French, Italian and Romansh) and in English. Names
// that are also ordinary words (Mark, Will, May, August, Claude) are left out on purpose.
const FIRST_NAMES = new Set(
  `
  aaron adam adrian adriana agnes alain alba albert alberto alessandra alessandro alessia alex alexander alexandra alexandre alfred alice alina
  amanda amelie amy ana andre andrea andreas andri andrew angela angelo anja ann anna anne annina antoine anton antonio armin arno aurelie aurora
  barbara beat beatrice ben benjamin bernadette bernard bernhard bettina bianca brian brigitte bruno camille carla carlo carmen carol caroline
  carolina catherine cecile celine chantal charlotte chiara chloe chris christa christian christina christine christoph christophe claudia claudio
  colin conradin corina corinne cornelia cristina damian dan daniel daniela daniele dario dave david davide debora deborah delphine denise dennis
  diana didier diego dominik dominique doris edith eduard edward elena elias elisa elisabeth elizabeth ella emanuel emanuele emil emilie emily
  emma enrico eric erich erika erwin esther eva fabian fabienne fabio fabrizio federica federico felix filippo flavia flavio florian flurin franca
  francesca francesco franco francois francoise frank franziska fred frederic fritz gabriel gabriela gabriele gabriella georg george gerard gerhard
  gian giacomo gianluca gianni gilles giorgio giovanna giovanni giulia giulio giuseppe gregor guido guillaume hanna hannah hans hanspeter harry
  heidi heinz helen helena helene henri henry hugo ilaria irene iris isabel isabella isabelle ivan ivo jacqueline jacques jakob james jan jana
  janine jasmin jason jean jean-claude jean-francois jean-luc jean-marc jean-paul jean-pierre jennifer jeremy jerome jessica joachim joel johann
  johanna johannes john jonas jonathan jose josef joseph josephine judith julia julian julie julien jurg juerg karin karl kaspar katharina kathrin
  katja kevin kim klaus kurt ladina lara larissa laura laurence laurent lea leandro lena leo leon leonardo lia lidia lina linda lionel lisa livia
  livio lorenz lorenzo louis luana luc luca lucas lucia lucie luigi luis luisa lukas manon manuel manuela marc marcel marcello marco margrit
  margrith maria marianne marie marie-claire marina mario marion marisa markus marlies marta martha martin martina mary massimo mathias mathieu
  matteo matthew matthias mattia maurice mauro max maxime melanie mia michael michel michela michele michelle mike mirco mirjam monica monika
  monique moritz nadia nadine natalie nathalie nicola nicolas nicole niklaus nils nina noah noemi nora olga oliver olivia olivier otto pamela
  paola paolo pascal pascale patricia patrick paul paula peter petra philipp philippe pia pierre pietro priska rachel rafael raffaele rahel
  ramona raphael regina regula reto riccardo richard rita robert roberta roberto rocco roger roland rolf roman romano ronald rosa rosmarie ruedi
  ruth sabina sabine sabrina samuel sandra sandro sara sarah sebastian sebastien selina seraina sergio severin silvan silvia silvio simon simona
  simone sofia sonja sophie stefan stefania stefanie stefano steffi stephan stephane stephanie steven susanne sven sylvia sylvie tamara tanja
  theo theresa thierry thomas tim timo tobias tom tommaso ueli urs ursina ursula valentin valentina valeria valerie vanessa vera verena victor
  vincent vincenzo viola walter werner william yann yannick yves yvonne zoe
  `
    .split(/\s+/)
    .filter(Boolean),
)

// Common surnames in Switzerland (German, French, Italian and Romansh) and in Italy and France. A
// capitalised word right before one of them is taken for a first name: "Ilvy Meier". Many German
// surnames are also nouns (Keller, Fischer, Koch), so a surname alone is never suggested.
const SURNAMES = new Set(
  `
  ackermann aebi aeschlimann amrein amstutz arnold bachmann bader baer bär baumann baumgartner beck berger bernasconi betschart bianchi bieri
  bischof blaser blum bolliger bonvin borer bosshard brand brunner bucher buehler bühler burkhalter burri buser caduff camenzind cattaneo
  christen clerc colombo conti crettenand dubois egger egli eichenberger fankhauser favre fehr felber ferrari fischer fontana forster frei
  frey fuchs furrer gasser gerber giger gisler graf gross gut haas hafner haller hartmann hauser hess hofer hofmann hofstetter huber hug
  imhof isler jaeggi jäggi jenni jost kaelin kälin kaufmann keller kessler kern kohler koller kuhn kunz kuster lang lehmann leu lienhard locher
  lüthi luethi maurer meier meyer moser mueller müller marti martin mathys merz monnier morel moretti niederberger notter nussbaumer oberholzer
  peter pfister plüss pluess portmann rey ricci riva rochat rossi roth rüegg ruegg rutishauser sager sauter schaer schär schaller scherrer
  schmid schmidt schneider schnyder schwarz schweizer sigrist sommer spycher stalder stauffer steiner stocker strebel studer stucki suter
  tanner thalmann thommen tobler trachsel urech vogel vogt wagner walser weber wenger widmer wirth wirz wolf wyss zahnd ziegler zimmermann zollinger
  zuber zürcher zurcher
  bernard blanc bonnet chevalier david dupont durand fournier garnier girard guerin lambert laurent leroy martin mercier michel moreau perrin
  petit robert roux simon thomas vincent baud berthoud bovet chappuis cuche gay jaquet matthey pittet ruchet
  barbieri bruno colombo costa de-luca esposito fumagalli galli gallo greco lombardi mancini marino pellegrini rinaldi romano russo santoro
  sartori villa caroni crivelli guidotti lepori pedrazzini quadri soldati
  `
    .split(/\s+/)
    .filter(Boolean)
    .map(fold),
)

// Words that are written with a capital and are not names: pronouns and articles at the start of a
// sentence, titles, greetings, the days and months, the people a letter is addressed to as a group,
// and nouns that often follow a name in German.
const NOT_NAMES = new Set(
  `
  im ins vom beim zum zur ich du er sie es wir ihr man mein meine dein deine sein seine unser unsere euer ihre ihr ihnen ihm uns mich dich sich
  der die das dem den des ein eine einer eines einem einen dies diese dieser dieses jener jene und oder aber auch noch nur bei mit von vom zu zum zur
  für fuer an am auf aus nach vor über ueber unter ohne um wie was wer wo wann warum ja nein bitte danke hallo hoi sali gruezi grüezi liebe lieber
  liebes sehr geehrte geehrter geehrtes werte werter geschaetzte geschätzte
  je tu il elle nous vous ils elles on mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs le la les un une des du au aux ce cet cette ces
  et ou mais donc car ni que qui quoi dont avec pour par sur sous dans chez sans bonjour bonsoir salut merci cher chere chers cheres madame monsieur
  mademoiselle messieurs mesdames
  io tu lui lei noi voi loro mio mia miei mie tuo tua suo sua nostro nostra vostro vostra il lo gli una uno dei degli delle della dello del al alla
  ai agli alle e o ma che chi cui con per tra fra su da di in buongiorno buonasera ciao salve grazie caro cara cari care gentile gentili egregio
  egregia spettabile signor signora signore signori signorina
  i you he she it we they me my your his her its our their the a an and or but if so to of in on at by for from with as is this that these those
  dear hello hi hey thanks thank regards best sir madam miss mister
  herr herrn frau fräulein fraeulein dr doktor prof professor docteur dottor dottore dottoressa hr fr mme mlle sig sigg dott avv ing arch mr mrs ms mx geb née nata attn
  team teams alle allerseits zusammen kollegen kolleginnen kollege kollegin damen herren leute
  tous toutes collegues collègues equipe équipe tutti tutte colleghi colleghe ragazzi squadra
  all everyone everybody folks guys there colleagues
  kunde kundin kunden client cliente clienti clients customer customers firma ditta societa società societe société entreprise company
  montag dienstag mittwoch donnerstag freitag samstag sonntag lundi mardi mercredi jeudi vendredi samedi dimanche
  lunedi lunedì martedi martedì mercoledi mercoledì giovedi giovedì venerdi venerdì sabato domenica
  monday tuesday wednesday thursday friday saturday sunday
  januar februar maerz märz april mai juni juli august september oktober november dezember
  janvier fevrier février mars avril juin juillet aout août septembre octobre novembre decembre décembre
  gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre dicembre
  january february march may june july october december
  präsident praesident präsidentin direktor direktorin leiter leiterin geschäftsführer geschäftsführerin inhaber inhaberin mitarbeiter
  mitarbeiterin sachbearbeiter sachbearbeiterin berater beraterin assistent assistentin pfarrer bundesrat bundesrätin gemeinderat stadtpräsident
  président présidente directeur directrice responsable gérant gérante presidente direttore direttrice responsabile titolare sindaco
  president director manager head chairman minister hiring valued members member friends friend kunden eltern mitglieder
  gruesse grüsse grüße gruss gruß saluti salutations sc
  bescheid unterlagen dokumente vertrag rechnung brief mail e-mail email termin dank info informationen antwort auskunft offerte angebot
  gemeinde stadt kanton bund amt behörde behoerde
  ag sa gmbh
  `
    .split(/\s+/)
    .filter(Boolean)
    .map(fold),
)

// Places and the world, which a greeting can address ("Hello World") but a company name can hold
// ("Zürich Versicherung AG", "ABB Schweiz AG").
const PLACES = new Set(
  'welt world monde mondo zürich zurich bern basel genf geneve genève lausanne luzern lugano schweiz suisse svizzera switzerland'.split(' ').map(fold),
)

// German nouns by their ending: a word after a name that ends like this is not part of the name.
// The stem must be long enough that a surname such as Jung or Dennis is not taken for one.
const NOUN_ENDING = /^.{3,}(?:ung|ungen|heit|heiten|keit|keiten|schaft|schaften|tion|tionen|taet|taeten|ismus|lagen|chen)$|^.{4,}(?:nis|nisse)$/

// Particles that start a surname: von Arx, van der Berg, de Montmollin, di Stefano, da Silva.
const PARTICLE = new Set(['von', 'van', 'vom', 'zu', 'zur', 'de', 'du', 'des', 'di', 'da', 'dal', 'dalla', 'del', 'della', 'ten', 'ter', 'af', 'le', 'la', 'der', 'den', 'dem', 'los', 'las'])
// The ones a surname can start with on its own (der, den, la, le only follow one of these).
const PARTICLE_START = new Set(['von', 'van', 'vom', 'zu', 'zur', 'de', 'du', 'des', 'di', 'da', 'dal', 'dalla', 'del', 'della', 'ten', 'ter', 'af'])

// Titles. The German ones are always written with a capital; the French and Italian words are
// often written in lower case in a sentence ("la signora Rossi"), their short forms never.
const TITLE = new RegExp(
  '(?<![\\p{L}\\p{N}.])(?:' +
    [
      'Herrn?',
      'Frau',
      'Hr\\.',
      'Fr\\.',
      'Dr\\.?',
      'Prof\\.?',
      '[Mm]onsieur',
      '[Mm]adame',
      '[Mm]ademoiselle',
      'M\\.',
      'Mme\\.?',
      'Mlle\\.?',
      '[Dd]octeur',
      '[Ss]ignor(?:a|ina|e)?',
      'Sig\\.(?:ra|na)?',
      'Sigg\\.',
      '[Dd]ott(?:\\.|or|ore|oressa)(?:ssa)?',
      'Avv\\.(?:to)?',
      'Ing\\.',
      'Arch\\.',
      'Mr\\.?',
      'Mrs\\.?',
      'Ms\\.?',
      'Miss',
      'Mx\\.?',
      // born as: "Anna Keller, geb. Huber", "née Dubois", "nata Rossi"
      'geb\\.',
      '[Nn]ée',
      '[Nn]ata',
    ].join('|') +
    ')(?=[ \\u00A0]+)',
  'gu',
)
// Titles after which German nouns may follow the name: take a second word only when it is clearly the name's.
const GERMAN_TITLE = /^(?:Herrn?|Frau|Hr\.|Fr\.|Dr\.?|Prof\.?|geb\.)$/

// A greeting at the start of a line, before the name of the person written to.
const GREETING = new RegExp(
  '(?:^|\\n)[ \\t]*(' +
    [
      'Gr[üu]ezi(?: mitenand)?',
      'Gr[üu]essech',
      'Gr[üu]ss Gott',
      'Hoi',
      'Sal[iü]',
      'Hallo',
      'Liebe[rs]?',
      'Sehr geehrte[rs]?',
      'Geschätzte[rs]?',
      'Werte[rs]?',
      'Guten (?:Tag|Morgen|Abend)',
      'Bonjour',
      'Bonsoir',
      'Salut',
      'Coucou',
      'Ch[èe]re?s?',
      'Ciao',
      'Salve',
      'Buongiorno',
      'Buonasera',
      'Car[oaie]',
      'Gentil(?:e|issim[oa])',
      'Egregi[oa]',
      'Dear(?:est)?',
      'Hello',
      'Hi',
      'Hey',
      'Good (?:morning|afternoon|evening)',
    ].join('|') +
    ')[ \\t]*,?[ \\t]+',
  'giu',
)
const GERMAN_GREETING = /^(?:gr|hoi|sal|hallo|liebe|sehr|gesch|werte|guten)/i

// The closing line of a letter, after which the next line is the name of the person who wrote it.
const CLOSING = new RegExp(
  '(?:^|\\n)[ \\t]*(?:' +
    [
      '(?:mit )?(?:freundliche[n]?|beste[n]?|liebe[n]?|herzliche[n]?|viele[n]?|sonnige[n]?|schöne[n]?) (?:gr[üu](?:ss|ß)e[n]?|gru(?:ss|ß))',
      'gr[üu](?:ss|ß)e',
      'gru(?:ss|ß)',
      'lg',
      'mfg',
      '(?:vielen |besten |herzlichen )?dank',
      'danke(?: schön| vielmals)?',
      '(?:bien )?cordialement',
      '(?:meilleures|sincères|cordiales|mes meilleures) salutations',
      'salutations(?: distinguées)?',
      'bien à (?:vous|toi)',
      'avec mes (?:meilleures|sincères) salutations',
      'merci(?: beaucoup| d’avance| d\'avance)?',
      '(?:cordiali|distinti|cari|tanti|cordialissimi) saluti',
      'un (?:caro |cordiale )?saluto',
      'saluti',
      'grazie(?: mille)?',
      '(?:best|kind|warm|warmest) regards',
      'regards',
      'best wishes',
      'best',
      'cheers',
      '(?:yours )?sincerely',
      'yours faithfully',
      'yours',
      'many thanks',
      'thanks(?: again)?',
      'thank you',
    ].join('|') +
    ')[ \\t]*[,.!]?[ \\t]*',
  'giu',
)

// A label at the start of a line that a name follows: the header of a forwarded e-mail, a form.
const LABEL = new RegExp(
  '(?:^|\\n)[ \\t]*(?:' +
    [
      'Name',
      'Vorname',
      'Nachname',
      'Familienname',
      'Von',
      'An',
      'Kopie',
      'Absender',
      'Empfänger(?:in)?',
      'Kontakt(?:person)?',
      'Ansprechperson',
      'Ansprechpartner(?:in)?',
      'Mandant(?:in)?',
      'Patient(?:in)?',
      'Kunde',
      'Kundin',
      'Mitarbeiter(?:in)?',
      'Nom',
      'Prénom',
      'De',
      'À',
      'Expéditeur',
      'Destinataire',
      'Nome',
      'Cognome',
      'Da',
      'A',
      'Mittente',
      'Destinatario',
      'Dipendente',
      'From',
      'To',
      'Cc',
      'Sender',
      'Contact',
      'Contatto',
      'Client',
      'Cliente',
      'Customer',
      'Employee',
      'Attn',
      'z\\. ?H\\.?',
      'c/o',
    ].join('|') +
    ')[ \\t]*:?[ \\t]+',
  'gu',
)
// "Anna Keller <anna.keller@example.com>": the name an e-mail program writes before the address.
const BEFORE_ADDRESS = /[ \u00A0]<[^\s<>@]{1,64}@[^\s<>]{1,255}>/gu

// Legal forms a company name ends with.
const LEGAL = new RegExp(
  '(?<![\\p{L}\\p{N}])(?:AG|SA|S\\.A\\.|GmbH|Sàrl|Sarl|SARL|S\\.à r\\.l\\.|Sagl|SAGL|KlG|KG|OHG|GbR|Ltd\\.?|LLC|LLP|Inc\\.?|Corp\\.?|plc|PLC|SpA|S\\.p\\.A\\.|Srl|SRL|S\\.r\\.l\\.|SE|BV|B\\.V\\.|NV|N\\.V\\.|SAS)(?![\\p{L}\\p{N}])',
  'gu',
)
const ENDS_WITH_LEGAL = new RegExp(`[ \\u00A0]${LEGAL.source.replace('(?<![\\p{L}\\p{N}])', '')}$`, 'u')

// An e-mail address that is a person's name: anna.keller@, anna_keller@, a.keller@.
const NAME_EMAIL = /(?<![\p{L}\p{N}._%+-])([\p{L}]{1,30})[._-]([\p{L}]{2,30})@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu
const ROLE_ADDRESS = new Set(['info', 'office', 'kontakt', 'contact', 'contatto', 'support', 'help', 'hilfe', 'admin', 'service', 'sales', 'verkauf', 'vendite', 'hr', 'jobs', 'team', 'mail', 'no', 'noreply', 'reply', 'billing', 'buchhaltung', 'contabilita', 'compta', 'hello', 'hallo', 'news', 'newsletter', 'webmaster', 'postmaster', 'privacy', 'datenschutz', 'security', 'it'])

/** Whether a term is a company by its legal form (AG, SA, GmbH, Sàrl, Sagl, Srl, Ltd, Inc, ...). */
export function nameCategory(term: string): 'PERSON' | 'COMPANY' {
  return ENDS_WITH_LEGAL.test(term.trim()) ? 'COMPANY' : 'PERSON'
}

const isCapital = (w: string): boolean => /^\p{Lu}/u.test(w)

/** A word written like a name: a capital, then small letters (not an acronym), no digits. */
function nameWord(t: Tok): boolean {
  return t.word.length >= 2 && isCapital(t.word) && /\p{Ll}/u.test(t.word) && !/\p{N}/u.test(t.word) && !NOT_NAMES.has(t.folded) && !PLACES.has(t.folded)
}

/** Words that may be part of a company name: written like a name, or in capitals (UBS, ABB), or with digits (3M). */
function companyWord(t: Tok): boolean {
  if (NOT_NAMES.has(t.folded) || !/\p{L}/u.test(t.word)) return false
  return isCapital(t.word) || /^\p{N}/u.test(t.word)
}

class Text {
  readonly toks: Tok[] = []
  constructor(readonly s: string) {
    for (const m of s.matchAll(WORD)) this.toks.push({ start: m.index, end: m.index + m[0].length, word: m[0], folded: fold(m[0]) })
  }

  /** The first word that starts at or after `pos`, with only spaces (no line break) before it. */
  wordAt(pos: number): number {
    let lo = 0
    let hi = this.toks.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.toks[mid]!.start < pos) lo = mid + 1
      else hi = mid
    }
    if (lo >= this.toks.length) return -1
    return /^[ \t ]*$/.test(this.s.slice(pos, this.toks[lo]!.start)) ? lo : -1
  }

  /** A one-letter initial with its dot: "A." in "A. Keller". */
  initial(i: number): boolean {
    const t = this.toks[i]!
    return /^\p{Lu}$/u.test(t.word) && this.s[t.end] === '.'
  }

  /** Whether word `i + 1` follows word `i` in the same name: one space between them, or ". " after an initial. */
  joined(i: number): boolean {
    const b = this.toks[i + 1]
    if (!b) return false
    const gap = this.s.slice(this.toks[i]!.end, b.start)
    return gap === ' ' || gap === ' ' || (this.initial(i) && (gap === '. ' || gap === '.'))
  }

  /** Whether the name clearly ends after word `i`: punctuation, a bracket, a line break or the end. */
  endsAfter(i: number): boolean {
    const rest = this.s.slice(this.toks[i]!.end, this.toks[i]!.end + 3)
    return rest === '' || /^[ \t ]*(?:$|[\n\r,;:!?()[\]"“”«»–—/]|\.(?:\s|$))/.test(rest)
  }

  /**
   * Read a name from word `i`: particles that start a surname, then up to three words written like
   * a name. `german`: a word after the first is taken only when the words before it are first names
   * or initials, or when the name clearly ends after it and it does not end like a German noun.
   */
  readName(i: number, german: boolean): { first: number; last: number } | null {
    let k = i
    while (k < this.toks.length && PARTICLE.has(this.toks[k]!.word) && this.joined(k) && k - i < 2) {
      if (k === i && !PARTICLE_START.has(this.toks[k]!.word)) return null
      k++
    }
    const head = this.toks[k]
    if (!head || !(nameWord(head) || this.initial(k))) return null
    let last = k
    let words = 1
    while (words < 3 && this.joined(last)) {
      const next = this.toks[last + 1]!
      const nameLike = nameWord(next) || (this.initial(last + 1) && this.joined(last + 1))
      if (!nameLike) break
      if (german) {
        let allFirst = true
        for (let j = k; j <= last; j++) if (!FIRST_NAMES.has(this.toks[j]!.folded) && !this.initial(j)) allFirst = false
        if (!allFirst && !(this.endsAfter(last + 1) && !NOUN_ENDING.test(next.folded))) break
      }
      last++
      words++
    }
    if (this.initial(last)) return null // a name does not end with an initial
    return { first: i, last }
  }
}

interface Raw {
  start: number
  end: number
  category: 'PERSON' | 'COMPANY'
  reason: HintReason
}

function titles(t: Text, out: Raw[]): void {
  for (const m of t.s.matchAll(TITLE)) {
    let pos = m.index + m[0].length
    let german = GERMAN_TITLE.test(m[0])
    // more titles: "Herr Dr. Rochat", "Gentile Sig.ra Dott.ssa Rossi"
    for (let n = 0; n < 2; n++) {
      // a title is always followed by a space: TITLE looks for one
      const rest = /^[ \u00A0]+/.exec(t.s.slice(pos))!
      const sticky = new RegExp(TITLE.source, 'uy')
      sticky.lastIndex = pos + rest[0].length
      const again = sticky.exec(t.s)
      if (!again) break
      if (GERMAN_TITLE.test(again[0])) german = true
      pos = again.index + again[0].length
    }
    let i = t.wordAt(pos)
    if (i < 0) continue
    // a role between the title and the name: "Herrn Präsident Huber", "Frau Doktor Meier"
    const role = t.toks[i]!
    if (isCapital(role.word) && !t.initial(i) && NOT_NAMES.has(role.folded) && t.joined(i) && nameWord(t.toks[i + 1]!)) i++
    const name = t.readName(i, german)
    if (name) out.push({ start: t.toks[name.first]!.start, end: t.toks[name.last]!.end, category: 'PERSON', reason: 'title' })
  }
}

function greetings(t: Text, out: Raw[]): void {
  for (const m of t.s.matchAll(GREETING)) {
    const pos = m.index + m[0].length
    if (TITLE_START.test(t.s.slice(pos))) continue // a title: titles() reads the name after it
    const i = t.wordAt(pos)
    if (i < 0) continue
    const name = t.readName(i, GERMAN_GREETING.test(m[1]!))
    // only a name that the line ends after: "Liebe Anna," but not "Hallo Anna wie geht's"
    if (name && t.endsAfter(name.last)) out.push({ start: t.toks[name.first]!.start, end: t.toks[name.last]!.end, category: 'PERSON', reason: 'greeting' })
  }
}
const TITLE_START = new RegExp(`^(?:${TITLE.source.replace('(?<![\\p{L}\\p{N}.])', '')})`, 'u')

function signatures(t: Text, out: Raw[]): void {
  for (const m of t.s.matchAll(CLOSING)) {
    let pos = m.index + m[0].length
    const lineEnd = t.s.indexOf('\n', pos)
    const rest = t.s.slice(pos, lineEnd < 0 ? undefined : lineEnd).trim()
    if (rest === '') {
      // the name is on the next line that has something on it (one empty line between at most)
      if (lineEnd < 0) continue
      pos = lineEnd + 1
      const blank = t.s.slice(pos).match(/^[ \t]*\r?\n/)
      if (blank) pos += blank[0].length
    }
    const end = t.s.indexOf('\n', pos)
    const line = t.s.slice(pos, end < 0 ? undefined : end)
    const lead = line.match(/^[ \t ]*/)![0].length
    let i = t.wordAt(pos + lead)
    if (i < 0) continue
    // a title in a signature: "Dr. Anna Keller"
    const titled = new RegExp(TITLE.source, 'uy')
    titled.lastIndex = pos + lead
    if (titled.exec(t.s)) i = t.wordAt(titled.lastIndex)
    if (i < 0) continue
    const name = t.readName(i, false)
    if (!name) continue
    let nouns = false
    for (let k = name.first; k <= name.last; k++) if (NOUN_ENDING.test(t.toks[k]!.folded)) nouns = true
    if (nouns) continue // "Abteilung Buchhaltung" is a department, not a person
    // the line holds the name and nothing else, a closing comma or dot aside
    const after = t.s.slice(t.toks[name.last]!.end, end < 0 ? undefined : end)
    if (!/^[ \t ]*[,.]?[ \t \r]*$/.test(after)) continue
    out.push({ start: t.toks[name.first]!.start, end: t.toks[name.last]!.end, category: 'PERSON', reason: 'signature' })
  }
}

function firstNames(t: Text, out: Raw[]): void {
  const n = t.toks.length
  for (let i = 0; i < n - 1; i++) {
    if (!FIRST_NAMES.has(t.toks[i]!.folded) || !isCapital(t.toks[i]!.word)) continue
    // more first names, then a surname: "Anna Maria Keller", "Hans Peter von Arx"
    let k = i
    while (k + 1 < n && t.joined(k) && FIRST_NAMES.has(t.toks[k + 1]!.folded) && isCapital(t.toks[k + 1]!.word) && k - i < 2) k++
    // a middle initial: "Anna M. Keller"
    if (k + 2 < n && t.joined(k) && t.initial(k + 1) && t.joined(k + 1)) k++
    if (!t.joined(k)) {
      if (k > i) out.push({ start: t.toks[i]!.start, end: t.toks[k]!.end, category: 'PERSON', reason: 'first-name' })
      i = k
      continue
    }
    let s = k + 1
    if (PARTICLE_START.has(t.toks[s]!.word) && t.joined(s)) s++
    const surname = t.toks[s]
    if (!surname || !nameWord(surname) || NOUN_ENDING.test(surname.folded)) {
      if (k > i) out.push({ start: t.toks[i]!.start, end: t.toks[k]!.end, category: 'PERSON', reason: 'first-name' })
      i = k
      continue
    }
    out.push({ start: t.toks[i]!.start, end: surname.end, category: 'PERSON', reason: 'first-name' })
    i = s
  }
}

function surnames(t: Text, out: Raw[]): void {
  for (let i = 1; i < t.toks.length; i++) {
    const last = t.toks[i]!
    if (!SURNAMES.has(last.folded) || !nameWord(last) || !t.joined(i - 1)) continue
    const first = t.toks[i - 1]!
    if (!nameWord(first) || NOUN_ENDING.test(first.folded) || SURNAMES.has(first.folded)) continue
    // A German noun before a surname ("Bäckerei Meier") is taken for a first name too: it is a
    // suggestion, and the shop of Mr Meier still names him.
    out.push({ start: first.start, end: last.end, category: 'PERSON', reason: 'surname' })
  }
}

function companies(t: Text, out: Raw[]): void {
  for (const m of t.s.matchAll(LEGAL)) {
    // the words before the legal form, at most four, joined by spaces or "&"
    let lo = 0
    let hi = t.toks.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (t.toks[mid]!.end <= m.index) lo = mid + 1
      else hi = mid
    }
    const i = lo - 1 // the last word before the legal form
    if (i < 0 || !/^[  ]$/.test(t.s.slice(t.toks[i]!.end, m.index))) continue
    let first = i
    let words = 0
    for (let k = i; k >= 0 && words < 4; k--) {
      const tok = t.toks[k]!
      if (!companyWord(tok)) break
      first = k
      words++
      if (k === 0) break
      const gap = t.s.slice(t.toks[k - 1]!.end, tok.start)
      if (/^[  ]$/.test(gap)) continue
      if (/^[  ]*[&+][  ]*$/.test(gap)) continue // Müller & Söhne AG
      break
    }
    // a capitalised word at the start that is a noun or an article, not the company's: "Rechnung Brunner AG"
    while (first < i && (NOT_NAMES.has(t.toks[first]!.folded) || NOUN_ENDING.test(t.toks[first]!.folded))) first++
    if (words === 0 || !companyWord(t.toks[first]!)) continue
    // "5400 Baden AG" is a town in the canton of Aargau, not a company
    if (first > 0 && /^\d{4}$/.test(t.toks[first - 1]!.word) && /^[ \u00A0]$/.test(t.s.slice(t.toks[first - 1]!.end, t.toks[first]!.start))) continue
    out.push({ start: t.toks[first]!.start, end: m.index + m[0].length, category: 'COMPANY', reason: 'legal-form' })
  }
}

function emails(t: Text, out: Raw[]): void {
  for (const m of t.s.matchAll(NAME_EMAIL)) {
    const a = fold(m[1]!)
    const b = fold(m[2]!)
    if (ROLE_ADDRESS.has(a) || ROLE_ADDRESS.has(b) || NOT_NAMES.has(b)) continue
    for (let i = 0; i < t.toks.length; i++) {
      const tok = t.toks[i]!
      if (tok.folded !== b || !nameWord(tok) || b.length < 3) continue
      // "Anna Keller" when the address is anna.keller@ (or a.keller@ and "A. Keller")
      const prev = i > 0 && t.joined(i - 1) ? t.toks[i - 1]! : null
      const full = prev && nameWord(prev) && (prev.folded === a || (a.length === 1 && prev.folded[0] === a))
      out.push({ start: full ? prev.start : tok.start, end: tok.end, category: 'PERSON', reason: 'email' })
    }
  }
}

const keyOf = termKey

function labels(t: Text, out: Raw[]): void {
  for (const m of t.s.matchAll(LABEL)) {
    const pos = m.index + m[0].length
    // "Von: Frau Keller": titles() reads it
    if (TITLE_START.test(t.s.slice(pos))) continue
    // a label needs its colon ("An: Anna Keller", not "An Anna denken"); only c/o, Attn and z. H. go without
    const colon = m[0].includes(':')
    if (!colon && !/^\s*(?:c\/o|Attn|z\.)/.test(m[0])) continue
    const i = t.wordAt(pos)
    if (i < 0) continue
    const name = t.readName(i, false)
    if (!name || !t.endsAfter(name.last)) continue
    if (!colon && !/^\s*(?:$|\n|<)/.test(t.s.slice(t.toks[name.last]!.end))) continue
    let nouns = false
    for (let k = name.first; k <= name.last; k++) if (NOUN_ENDING.test(t.toks[k]!.folded)) nouns = true
    if (nouns) continue
    // a company after a label ("Kunde: Brunner AG") is read by companies(), which ends at its legal form
    out.push({ start: t.toks[name.first]!.start, end: t.toks[name.last]!.end, category: 'PERSON', reason: 'label' })
  }
  for (const m of t.s.matchAll(BEFORE_ADDRESS)) {
    // the words just before the address, on the same line
    let lo = 0
    let hi = t.toks.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (t.toks[mid]!.end <= m.index) lo = mid + 1
      else hi = mid
    }
    const last = lo - 1
    // "Anna Keller <…>" or "\"Anna Keller\" <…>"
    if (last < 0 || !/^["”]?$/.test(t.s.slice(t.toks[last]!.end, m.index)) || !nameWord(t.toks[last]!)) continue
    let first = last
    // a comma ("Keller, Anna") is not crossed: a dictionary term never holds one, so each part is its own
    while (first > 0 && last - first < 2 && nameWord(t.toks[first - 1]!) && /^[ \u00A0]$/.test(t.s.slice(t.toks[first - 1]!.end, t.toks[first]!.start))) first--
    out.push({ start: t.toks[first]!.start, end: t.toks[last]!.end, category: 'PERSON', reason: 'label' })
  }
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean => a.start < b.end && b.start < a.end

const ORDER: Record<HintReason, number> = { 'legal-form': 0, title: 1, label: 2, signature: 3, greeting: 4, 'first-name': 5, surname: 6, email: 7 }

/**
 * Names in `text` that are probably names and are not replaced yet, each once, in the order the
 * text first writes them. Nothing here replaces anything: the caller shows them, the person
 * decides, and an accepted one goes into a dictionary (hintEntries).
 */
export function nameHints(text: string, opts: NameHintOptions = {}): NameHint[] {
  const s = text.length > HINT_LIMIT ? text.slice(0, HINT_LIMIT) : text
  const t = new Text(s)
  const raw: Raw[] = []
  companies(t, raw)
  titles(t, raw)
  signatures(t, raw)
  greetings(t, raw)
  firstNames(t, raw)
  surnames(t, raw)
  emails(t, raw)
  labels(t, raw)

  // overlapping suggestions: the longer one, then the more certain rule
  raw.sort((a, b) => b.end - b.start - (a.end - a.start) || ORDER[a.reason] - ORDER[b.reason])
  const kept: Raw[] = []
  for (const r of raw) if (!kept.some((k) => overlaps(k, r))) kept.push(r)
  kept.sort((a, b) => a.start - b.start)

  // one suggestion per name, the first way it is written
  const byKey = new Map<string, { term: string; category: 'PERSON' | 'COMPANY'; reason: HintReason; at: number }>()
  for (const r of kept) {
    const term = s.slice(r.start, r.end)
    const key = keyOf(term)
    if (!key || byKey.has(key)) continue
    byKey.set(key, { term, category: r.category, reason: r.reason, at: r.start })
  }

  // A one-word name that is the first or last word of exactly one longer name of a person is that
  // person: "Frau Keller" and "Anna Keller", "Liebe Anna" and "Anna Keller".
  const people = [...byKey.entries()].filter(([k, v]) => v.category === 'PERSON' && k.includes(' '))
  const variants = new Map<string, string[]>()
  for (const [key, v] of [...byKey.entries()]) {
    if (v.category !== 'PERSON' || key.includes(' ')) continue
    const owners = people.filter(([k]) => {
      const w = k.split(' ')
      return w[0] === key || w[w.length - 1] === key
    })
    if (owners.length !== 1) continue
    const owner = owners[0]![0]
    variants.set(owner, [...(variants.get(owner) ?? []), v.term])
    byKey.delete(key)
  }
  // A company also written without its legal form: "Brunner Logistik AG" and "die Brunner Logistik".
  for (const [key, v] of byKey) {
    if (v.category !== 'COMPANY') continue
    const bare = v.term.replace(ENDS_WITH_LEGAL, '').trim()
    const bareKey = keyOf(bare)
    if (!bareKey || bareKey === key || (!bareKey.includes(' ') && bareKey.length < 4) || NOT_NAMES.has(bareKey)) continue
    const seen = dictionaryMatches(s, compileDictionary([{ term: bare, category: 'COMPANY', fuzzy: false }]))
    if (seen.some((x) => !kept.some((k) => k.start <= x.start && x.end <= k.end))) variants.set(key, [...(variants.get(key) ?? []), bare])
  }

  const hints: NameHint[] = []
  for (const [key, v] of byKey) {
    if (opts.ignore?.has(key)) continue
    const hint: NameHint = { term: v.term, category: v.category, variants: variants.get(key) ?? [], spans: [], reason: v.reason, key }
    // every place it is written, found as the dictionary will find it once it is accepted
    const dict = compileDictionary(hintEntries(hint))
    // a place already replaced (the address it is part of, a name in the person's list) is not one to suggest
    hint.spans = dictionaryMatches(s, dict)
      .map((x) => ({ start: x.start, end: x.end }))
      .filter((sp) => !opts.covered?.some((c) => overlaps(c, sp)))
    if (hint.spans.length > 0) hints.push(hint)
  }
  return hints.sort((a, b) => a.spans[0]!.start - b.spans[0]!.start)
}

/**
 * The dictionary entries for an accepted name: the name and the ways the text also writes it, all
 * with the name's placeholder. Fuzzy, so a typo or a missing umlaut is still found.
 */
export function hintEntries(hint: Pick<NameHint, 'term' | 'category' | 'variants'>, label?: string): DictionaryEntry[] {
  const entry = (term: string): DictionaryEntry => ({
    term,
    category: hint.category,
    // a typo or a missing umlaut in a long name; a short one exactly, so "Keller" never finds "Kellner"
    fuzzy: termKey(term).replace(/ /g, '').length >= 8,
    ...(term === hint.term ? {} : { entity: hint.term }),
    ...(label === undefined ? {} : { label }),
  })
  return [entry(hint.term), ...hint.variants.map(entry)]
}

/**
 * Names typed one by one ("Anna Keller; Keller") linked as the hints link them: a one-word name of
 * a person that is the first or last word of exactly one longer name in the same list, of the
 * same category, gets that name's placeholder. Entries that already say what they stand for are kept.
 */
export function linkNames(entries: readonly DictionaryEntry[]): DictionaryEntry[] {
  const long = entries.filter((e) => e.entity === undefined && keyOf(e.term).includes(' '))
  return entries.map((e) => {
    if (e.entity !== undefined) return e
    const key = keyOf(e.term)
    if (!key || key.includes(' ')) return e
    const owners = long.filter((o) => {
      if (o.category !== e.category) return false
      const w = keyOf(o.term).split(' ')
      return w[0] === key || w[w.length - 1] === key
    })
    // two names with the same word (Anna Keller, Thomas Keller): which one is meant is not known
    const distinct = new Set(owners.map((o) => keyOf(o.term)))
    return distinct.size === 1 ? { ...e, entity: owners[0]!.term } : e
  })
}
