/**
 * Local bank logo catalog & resolver for Nigerian commercial banks,
 * non-interest banks, merchant banks, PSBs, mortgage banks, and fintech/MFBs.
 *
 * Resolution order:
 *   1. Sanitized external HTTPS `apiLogoUrl` (if provided by a backend API)
 *   2. Exact CBN / Flutterwave / NIBSS / Paystack bank code lookup
 *   3. Normalized bank-name keyword & alias matching (specific-before-generic)
 *   4. `null` when unknown (UI falls back to stylized initials badge)
 */

const BASE = "/bank-logos";

const LOGOS = {
  // Commercial Banks
  accessBank: `${BASE}/access-bank.png`,
  alatByWema: `${BASE}/alat-by-wema.png`,
  alphaMorganBank: `${BASE}/alpha-morgan-bank.png`,
  citibankNigeria: `${BASE}/citibank-nigeria.png`,
  ecobankNigeria: `${BASE}/ecobank-nigeria.png`,
  fcmb: `${BASE}/fcmb.png`,
  fidelityBank: `${BASE}/fidelity-bank.png`,
  firstBank: `${BASE}/first-bank-of-nigeria.png`,
  globusBank: `${BASE}/globus-bank.png`,
  gtbank: `${BASE}/gtbank.png`,
  heritageBank: `${BASE}/heritage-bank.png`,
  keystoneBank: `${BASE}/keystone-bank.png`,
  optimusBank: `${BASE}/optimus-bank.png`,
  parallexBank: `${BASE}/parallex-bank.png`,
  polarisBank: `${BASE}/polaris-bank.png`,
  premiumTrustBank: `${BASE}/premiumtrust-bank.png`,
  providusBank: `${BASE}/providus-bank.png`,
  signatureBank: `${BASE}/signature-bank.png`,
  stanbicIbtc: `${BASE}/stanbic-ibtc-bank.svg`,
  standardChartered: `${BASE}/standard-chartered-bank.png`,
  sterlingBank: `${BASE}/sterling-bank.png`,
  suntrustBank: `${BASE}/suntrust-bank.png`,
  titanTrustBank: `${BASE}/titan-trust-bank.png`,
  uba: `${BASE}/uba.png`,
  unionBank: `${BASE}/union-bank.png`,
  unityBank: `${BASE}/unity-bank.png`,
  wemaBank: `${BASE}/wema-bank.png`,
  zenithBank: `${BASE}/zenith-bank.png`,

  // Non-Interest & Merchant Banks
  alternativeBank: `${BASE}/alternative-bank.png`,
  coronationMerchantBank: `${BASE}/coronation-merchant-bank.png`,
  fbnquestMerchantBank: `${BASE}/fbnquest-merchant-bank.svg`,
  fsdhMerchantBank: `${BASE}/fsdh-merchant-bank.png`,
  greenwichMerchantBank: `${BASE}/greenwich-merchant-bank.png`,
  jaizBank: `${BASE}/jaiz-bank.png`,
  lotusBank: `${BASE}/lotus-bank.png`,
  novaMerchantBank: `${BASE}/nova-merchant-bank.png`,
  randMerchantBank: `${BASE}/rand-merchant-bank.png`,
  tajBank: `${BASE}/taj-bank.png`,

  // Payment Service Banks (PSBs)
  ninePsb: `${BASE}/9psb.png`,
  hopePsb: `${BASE}/hope-psb.png`,
  momoPsb: `${BASE}/momo-psb.png`,
  moneyMasterPsb: `${BASE}/moneymaster-psb.jpg`,
  smartCashPsb: `${BASE}/smartcash-psb.png`,

  // Top Fintechs & MFBs
  abMfb: `${BASE}/ab-mfb.jpg`,
  accionMfb: `${BASE}/accion-mfb.png`,
  branch: `${BASE}/branch.png`,
  carbon: `${BASE}/carbon.png`,
  chipperCash: `${BASE}/chipper-cash.jpg`,
  cowrywise: `${BASE}/cowrywise.jpg`,
  dotMfb: `${BASE}/dot-mfb.png`,
  eyowo: `${BASE}/eyowo.png`,
  fairmoneyMfb: `${BASE}/fairmoney-mfb.png`,
  finatrustMfb: `${BASE}/finatrust-mfb.jpg`,
  flutterwaveMfb: `${BASE}/flutterwave-mfb.png`,
  gomoney: `${BASE}/gomoney.png`,
  kongapay: `${BASE}/kongapay.png`,
  krediMoneyMfb: `${BASE}/kredi-money-mfb.png`,
  kudaBank: `${BASE}/kuda-bank.png`,
  lapoMfb: `${BASE}/lapo-mfb.jpg`,
  mintynMfb: `${BASE}/mintyn-mfb.png`,
  mkoboMfb: `${BASE}/mkobo-mfb.jpg`,
  moniepoint: `${BASE}/moniepoint.png`,
  mutualTrustMfb: `${BASE}/mutual-trust-mfb.jpg`,
  nownow: `${BASE}/nownow.svg`,
  opay: `${BASE}/opay.png`,
  paga: `${BASE}/paga.png`,
  palmpay: `${BASE}/palmpay.png`,
  paystackMfb: `${BASE}/paystack-mfb.png`,
  paystackTitan: `${BASE}/paystack-titan.png`,
  peaceMfb: `${BASE}/peace-mfb.png`,
  piggyvest: `${BASE}/piggyvest.jpg`,
  pocketApp: `${BASE}/pocket-app.png`,
  renmoneyMfb: `${BASE}/renmoney-mfb.jpg`,
  rubiesMfb: `${BASE}/rubies-mfb.png`,
  safeHavenMfb: `${BASE}/safehaven-mfb.png`,
  sparkleMfb: `${BASE}/sparkle-mfb.png`,
  umuchinemereMfb: `${BASE}/umuchinemere-mfb.png`,
  vfdMfb: `${BASE}/vfd-mfb.png`,

  // Additional Major Nigerian MFBs & Mortgage Banks
  nineJaPayMfb: `${BASE}/9japay-mfb.png`,
  abbeyMortgageBank: `${BASE}/abbey-mortgage-bank.png`,
  aellaMfb: `${BASE}/aella-mfb.png`,
  akuMfb: `${BASE}/aku-mfb.png`,
  asoSavings: `${BASE}/asosavings.png`,
  bankitMfb: `${BASE}/bankit-mfb.png`,
  baobabMfb: `${BASE}/baobab-mfb.png`,
  bellbankMfb: `${BASE}/bellbank-mfb.png`,
  bowenMfb: `${BASE}/bowen-mfb.png`,
  cashconnectMfb: `${BASE}/cashconnect-mfb.png`,
  cemcsMfb: `${BASE}/cemcs-mfb.png`,
  corestepMfb: `${BASE}/corestep-mfb.png`,
  ekondoMfb: `${BASE}/ekondo-mfb.png`,
  fcmbMfb: `${BASE}/fcmb-mfb.png`,
  firmusMfb: `${BASE}/firmus-mfb.png`,
  groomingMfb: `${BASE}/grooming-mfb.png`,
  hasalMfb: `${BASE}/hasal-mfb.png`,
  infinityMfb: `${BASE}/infinity-mfb.png`,
  infinityTrustMortgage: `${BASE}/infinity-trust-mortgage-bank.png`,
  linksMfb: `${BASE}/links-mfb.png`,
  livingtrustMortgage: `${BASE}/livingtrust-mortgage-bank.svg`,
  lomaMfb: `${BASE}/loma-mfb.png`,
  mayfreshMortgage: `${BASE}/mayfresh-mortgage-bank.png`,
  mutualBenefitsMfb: `${BASE}/mutual-benefits-mfb.png`,
  nirsalMfb: `${BASE}/nirsal-mfb.png`,
  npfMfb: `${BASE}/npf-mfb.png`,
  personalTrustMfb: `${BASE}/personal-trust-mfb.png`,
  petraMfb: `${BASE}/petra-mfb.png`,
  platinumMortgage: `${BASE}/platinum-mortgage-bank.png`,
  prospaCapitalMfb: `${BASE}/prospa-capital-mfb.png`,
  quickfundMfb: `${BASE}/quickfund-mfb.png`,
  rehobothMfb: `${BASE}/rehoboth-mfb.png`,
  stanfordMfb: `${BASE}/stanford-mfb.png`,
  stellasMfb: `${BASE}/stellas-mfb.png`,
  tangerineMoney: `${BASE}/tangerine-money.png`,
  uhuruMfb: `${BASE}/uhuru-mfb.png`,
  unicalMfb: `${BASE}/unical-mfb.png`,
  unilagMfb: `${BASE}/unilag-mfb.png`,
  wayaMfb: `${BASE}/waya-mfb.png`,
} as const;

/**
 * Exact lookup by CBN 3-digit code, Paystack/Flutterwave bank code, or 6-digit NIBSS NIP code.
 * Keys are uppercase-normalized.
 */
export const BANK_LOGO_BY_CODE: Readonly<Record<string, string>> = {
  // Commercial Banks (3-digit CBN + 6-digit NIBSS NIP)
  "044": LOGOS.accessBank,
  "063": LOGOS.accessBank, // Access Bank (Diamond)
  "000014": LOGOS.accessBank,
  "000005": LOGOS.accessBank, // Legacy Diamond NIP code

  "023": LOGOS.citibankNigeria,
  "000009": LOGOS.citibankNigeria,

  "050": LOGOS.ecobankNigeria,
  "000010": LOGOS.ecobankNigeria,

  "070": LOGOS.fidelityBank,
  "000007": LOGOS.fidelityBank,

  "011": LOGOS.firstBank,
  "000016": LOGOS.firstBank,

  "214": LOGOS.fcmb,
  "000003": LOGOS.fcmb,

  "103": LOGOS.globusBank,
  "00103": LOGOS.globusBank,
  "000027": LOGOS.globusBank,

  "058": LOGOS.gtbank,
  "000013": LOGOS.gtbank,

  "030": LOGOS.heritageBank,
  "000020": LOGOS.heritageBank,

  "082": LOGOS.keystoneBank,
  "000002": LOGOS.keystoneBank,

  "107": LOGOS.optimusBank,
  "000036": LOGOS.optimusBank,

  "104": LOGOS.parallexBank,
  "000030": LOGOS.parallexBank,

  "076": LOGOS.polarisBank,
  "000008": LOGOS.polarisBank,

  "105": LOGOS.premiumTrustBank,
  "000031": LOGOS.premiumTrustBank,

  "101": LOGOS.providusBank,
  "000023": LOGOS.providusBank,

  "106": LOGOS.signatureBank,
  "000034": LOGOS.signatureBank,

  "221": LOGOS.stanbicIbtc,
  "000012": LOGOS.stanbicIbtc,

  "068": LOGOS.standardChartered,
  "000021": LOGOS.standardChartered,

  "232": LOGOS.sterlingBank,
  "000001": LOGOS.sterlingBank,

  "100": LOGOS.suntrustBank,
  "000022": LOGOS.suntrustBank,

  "102": LOGOS.titanTrustBank,
  "000025": LOGOS.titanTrustBank,

  "032": LOGOS.unionBank,
  "000018": LOGOS.unionBank,

  "033": LOGOS.uba,
  "000004": LOGOS.uba,

  "215": LOGOS.unityBank,
  "000011": LOGOS.unityBank,

  "035": LOGOS.wemaBank,
  "000017": LOGOS.wemaBank,
  "035A": LOGOS.alatByWema,

  "057": LOGOS.zenithBank,
  "000015": LOGOS.zenithBank,

  "108": LOGOS.alphaMorganBank,

  // Non-Interest & Merchant Banks
  "301": LOGOS.jaizBank,
  "000006": LOGOS.jaizBank,

  "302": LOGOS.tajBank,
  "000026": LOGOS.tajBank,

  "303": LOGOS.lotusBank,
  "000029": LOGOS.lotusBank,

  "304": LOGOS.alternativeBank,
  "000304": LOGOS.alternativeBank,
  "000037": LOGOS.alternativeBank,

  "559": LOGOS.coronationMerchantBank,
  "060001": LOGOS.coronationMerchantBank,

  "560": LOGOS.fbnquestMerchantBank,
  "060002": LOGOS.fbnquestMerchantBank,

  "501": LOGOS.fsdhMerchantBank,
  "400001": LOGOS.fsdhMerchantBank,

  "562": LOGOS.greenwichMerchantBank,
  "060004": LOGOS.greenwichMerchantBank,

  "561": LOGOS.novaMerchantBank,
  "060003": LOGOS.novaMerchantBank,

  "502": LOGOS.randMerchantBank,
  "000024": LOGOS.randMerchantBank,

  // Payment Service Banks (PSBs)
  "120001": LOGOS.ninePsb,
  "120002": LOGOS.hopePsb,
  "120003": LOGOS.momoPsb,
  "120004": LOGOS.smartCashPsb,
  "120005": LOGOS.moneyMasterPsb,

  // Top Fintechs & MFBs
  "999992": LOGOS.opay,
  "305": LOGOS.opay,
  "100004": LOGOS.opay,

  "999991": LOGOS.palmpay,
  "100033": LOGOS.palmpay,

  "50515": LOGOS.moniepoint,
  "090405": LOGOS.moniepoint,

  "50211": LOGOS.kudaBank,
  "090267": LOGOS.kudaBank,

  "566": LOGOS.vfdMfb,
  "090110": LOGOS.vfdMfb,

  "565": LOGOS.carbon,
  "100026": LOGOS.carbon,

  "51318": LOGOS.fairmoneyMfb,
  "090551": LOGOS.fairmoneyMfb,

  "100002": LOGOS.paga,
  "327": LOGOS.paga,

  "50126": LOGOS.eyowo,
  "090328": LOGOS.eyowo,

  "51310": LOGOS.sparkleMfb,
  "090325": LOGOS.sparkleMfb,

  "125": LOGOS.rubiesMfb,
  "090175": LOGOS.rubiesMfb,

  "50304": LOGOS.mintynMfb,
  "090281": LOGOS.mintynMfb,

  "00716": LOGOS.pocketApp,

  "100022": LOGOS.gomoney,

  "FC40163": LOGOS.branch,
  "050006": LOGOS.branch,

  "090198": LOGOS.renmoneyMfb,

  "100032": LOGOS.nownow,

  "100039": LOGOS.paystackTitan,
  "51457": LOGOS.paystackMfb,

  "090567": LOGOS.flutterwaveMfb,

  "51113": LOGOS.safeHavenMfb,
  "090286": LOGOS.safeHavenMfb,

  "50162": LOGOS.dotMfb,
  "090470": LOGOS.dotMfb,

  "50200": LOGOS.krediMoneyMfb,
  "090380": LOGOS.krediMoneyMfb,

  "602": LOGOS.accionMfb,
  "090134": LOGOS.accionMfb,

  "090177": LOGOS.lapoMfb,

  "090270": LOGOS.abMfb,

  "50743": LOGOS.peaceMfb,
  "090402": LOGOS.peaceMfb,

  "090151": LOGOS.mutualTrustMfb,

  "090111": LOGOS.finatrustMfb,

  "090514": LOGOS.umuchinemereMfb,

  "090455": LOGOS.mkoboMfb,

  "100025": LOGOS.kongapay,

  // Additional Major Nigerian MFBs & Mortgage Banks
  "090629": LOGOS.nineJaPayMfb,
  "404": LOGOS.abbeyMortgageBank,
  "070010": LOGOS.abbeyMortgageBank,
  "50315": LOGOS.aellaMfb,
  "51336": LOGOS.akuMfb,
  "401": LOGOS.asoSavings,
  "090001": LOGOS.asoSavings,
  "50572": LOGOS.bankitMfb,
  "MFB50992": LOGOS.baobabMfb,
  "090136": LOGOS.baobabMfb,
  "51100": LOGOS.bellbankMfb,
  "50931": LOGOS.bowenMfb,
  "090148": LOGOS.bowenMfb,
  "865": LOGOS.cashconnectMfb,
  "090360": LOGOS.cashconnectMfb,
  "50823": LOGOS.cemcsMfb,
  "090154": LOGOS.cemcsMfb,
  "50204": LOGOS.corestepMfb,
  "090365": LOGOS.corestepMfb,
  "098": LOGOS.ekondoMfb,
  "51241": LOGOS.fcmbMfb,
  "51314": LOGOS.firmusMfb,
  "090366": LOGOS.firmusMfb,
  "51276": LOGOS.groomingMfb,
  "50383": LOGOS.hasalMfb,
  "090121": LOGOS.hasalMfb,
  "50457": LOGOS.infinityMfb,
  "090157": LOGOS.infinityMfb,
  "070016": LOGOS.infinityTrustMortgage,
  "50549": LOGOS.linksMfb,
  "070007": LOGOS.livingtrustMortgage,
  "50491": LOGOS.lomaMfb,
  "90003": LOGOS.mayfreshMortgage,
  "090190": LOGOS.mutualBenefitsMfb,
  "51304": LOGOS.nirsalMfb,
  "090194": LOGOS.nirsalMfb,
  "50629": LOGOS.npfMfb,
  "070001": LOGOS.npfMfb,
  "51146": LOGOS.personalTrustMfb,
  "090135": LOGOS.personalTrustMfb,
  "50746": LOGOS.petraMfb,
  "268": LOGOS.platinumMortgage,
  "070013": LOGOS.platinumMortgage,
  "100052": LOGOS.prospaCapitalMfb,
  "51293": LOGOS.quickfundMfb,
  "50761": LOGOS.rehobothMfb,
  "090162": LOGOS.stanfordMfb,
  "51253": LOGOS.stellasMfb,
  "51269": LOGOS.tangerineMoney,
  "51322": LOGOS.uhuruMfb,
  "50871": LOGOS.unicalMfb,
  "51316": LOGOS.unilagMfb,
  "51355": LOGOS.wayaMfb,
};

interface BankLogoMatcher {
  pattern: RegExp;
  logo: string;
}

/**
 * Normalized bank-name matchers ordered SPECIFIC-BEFORE-GENERIC.
 * Input text is lowercased with punctuation collapsed to single spaces before matching.
 * Short acronyms use strict word boundaries (\b) to avoid false positives.
 */
export const BANK_LOGO_MATCHERS: readonly BankLogoMatcher[] = [
  // Specific sub-brands / compound names FIRST (before parent bank matchers)
  { pattern: /\balat\b/, logo: LOGOS.alatByWema },
  { pattern: /\b(?:paystack\s+titan|titan\s+paystack)\b/, logo: LOGOS.paystackTitan },
  { pattern: /\bpaystack\b/, logo: LOGOS.paystackMfb },
  { pattern: /\bfcmb\s+(?:mfb|microfinance)\b/, logo: LOGOS.fcmbMfb },
  { pattern: /\b(?:fbnquest|fbn\s+quest|quest\s+merchant)\b/, logo: LOGOS.fbnquestMerchantBank },
  { pattern: /\binfinity\s+trust\b/, logo: LOGOS.infinityTrustMortgage },
  { pattern: /\bmutual\s+benefits\b/, logo: LOGOS.mutualBenefitsMfb },
  { pattern: /\bmutual\s+trust\b/, logo: LOGOS.mutualTrustMfb },

  // Top Fintechs & Wallets
  { pattern: /\b(?:opay|paycom)\b/, logo: LOGOS.opay },
  { pattern: /\bpalmpay\b/, logo: LOGOS.palmpay },
  { pattern: /\bmoniepoint\b/, logo: LOGOS.moniepoint },
  { pattern: /\bkuda\b/, logo: LOGOS.kudaBank },
  { pattern: /\bvfd\b/, logo: LOGOS.vfdMfb },
  { pattern: /\bcarbon\b/, logo: LOGOS.carbon },
  { pattern: /\bfairmoney\b|\bfair\s+money\b/, logo: LOGOS.fairmoneyMfb },
  { pattern: /\bpaga\b|\bpagatech\b/, logo: LOGOS.paga },
  { pattern: /\beyowo\b/, logo: LOGOS.eyowo },
  { pattern: /\bsparkle\b/, logo: LOGOS.sparkleMfb },
  { pattern: /\brubies\b/, logo: LOGOS.rubiesMfb },
  { pattern: /\bmintyn\b|\bmintfinex\b|\bmint\s+finex\b|\bmint\s+(?:mfb|microfinance|bank)\b/, logo: LOGOS.mintynMfb },
  { pattern: /\bpocket\s*app\b|\bpocketapp\b|\bpocket\s+by\s+piggyvest\b/, logo: LOGOS.pocketApp },
  { pattern: /\bpiggyvest\b|\bpiggy\s+vest\b/, logo: LOGOS.piggyvest },
  { pattern: /\bgomoney\b|\bgo\s+money\b/, logo: LOGOS.gomoney },
  { pattern: /^branch$|\bbranch\s+(?:international|finance|mfb|microfinance|nigeria)\b/, logo: LOGOS.branch },
  { pattern: /\brenmoney\b|\bren\s+money\b/, logo: LOGOS.renmoneyMfb },
  { pattern: /\bnownow\b|\bnow\s+now\b|\bcontec\s+global\b/, logo: LOGOS.nownow },
  { pattern: /\bflutterwave\b/, logo: LOGOS.flutterwaveMfb },
  { pattern: /\bsafe\s*haven\b/, logo: LOGOS.safeHavenMfb },
  { pattern: /^dot$|\bdot\s+(?:mfb|microfinance|bank)\b/, logo: LOGOS.dotMfb },
  { pattern: /\bkredi\s*money\b|\bkredi\b/, logo: LOGOS.krediMoneyMfb },
  { pattern: /\baccion\b/, logo: LOGOS.accionMfb },
  { pattern: /\blapo\b/, logo: LOGOS.lapoMfb },
  { pattern: /\bab\s+(?:mfb|microfinance)\b/, logo: LOGOS.abMfb },
  { pattern: /\bpeace\s+(?:mfb|microfinance)\b/, logo: LOGOS.peaceMfb },
  { pattern: /\bfinatrust\b|\bfina\s+trust\b/, logo: LOGOS.finatrustMfb },
  { pattern: /\bumuchinemere\b/, logo: LOGOS.umuchinemereMfb },
  { pattern: /\bmkobo\b/, logo: LOGOS.mkoboMfb },
  { pattern: /\bkongapay\b|\bkonga\s+pay\b|\bzinternet\b/, logo: LOGOS.kongapay },
  { pattern: /\bchipper\b/, logo: LOGOS.chipperCash },
  { pattern: /\bcowrywise\b/, logo: LOGOS.cowrywise },

  // Payment Service Banks (PSBs)
  { pattern: /\bmomo\s*psb\b|\bmtn\s+momo\b|\bmomo\s+payment\b|^momo$/, logo: LOGOS.momoPsb },
  { pattern: /\bsmart\s*cash\b|\bairtel\s+smartcash\b/, logo: LOGOS.smartCashPsb },
  { pattern: /\b9psb\b|\b9\s*payment\b|\b9mobile\b/, logo: LOGOS.ninePsb },
  { pattern: /\bhope\s*psb\b|\bhope\s+payment\b/, logo: LOGOS.hopePsb },
  { pattern: /\bmoney\s*master\b/, logo: LOGOS.moneyMasterPsb },

  // Commercial Banks
  { pattern: /\baccess\s+bank\b|\baccess\s+diamond\b|\bdiamond\s+bank\b|^access$/, logo: LOGOS.accessBank },
  { pattern: /\bcitibank\b|\bciti\s+bank\b/, logo: LOGOS.citibankNigeria },
  { pattern: /\becobank\b|\beco\s+bank\b/, logo: LOGOS.ecobankNigeria },
  { pattern: /\bfidelity\s+bank\b|^fidelity$/, logo: LOGOS.fidelityBank },
  { pattern: /\bfirst\s+city\s+monument\b|\bfcmb\b/, logo: LOGOS.fcmb },
  { pattern: /\bfirst\s+bank\b|\bfirstbank\b|\bfbn\b/, logo: LOGOS.firstBank },
  { pattern: /\bglobus\s+bank\b|^globus$/, logo: LOGOS.globusBank },
  { pattern: /\bguaranty\s+trust\b|\bgtbank\b|\bgt\s+bank\b|\bgtco\b|\bgtb\b/, logo: LOGOS.gtbank },
  { pattern: /\bheritage\s+bank\b|^heritage$/, logo: LOGOS.heritageBank },
  { pattern: /\bkeystone\s+bank\b|^keystone$/, logo: LOGOS.keystoneBank },
  { pattern: /\boptimus\s+bank\b|^optimus$/, logo: LOGOS.optimusBank },
  { pattern: /\bparallex\s+bank\b|^parallex$/, logo: LOGOS.parallexBank },
  { pattern: /\bpolaris\s+bank\b|\bskye\s+bank\b|^polaris$/, logo: LOGOS.polarisBank },
  { pattern: /\bpremium\s*trust\b/, logo: LOGOS.premiumTrustBank },
  { pattern: /\bprovidus\s+bank\b|^providus$/, logo: LOGOS.providusBank },
  { pattern: /\bsignature\s+bank\b/, logo: LOGOS.signatureBank },
  { pattern: /\bstanbic\b/, logo: LOGOS.stanbicIbtc },
  { pattern: /\bstandard\s+chartered\b/, logo: LOGOS.standardChartered },
  { pattern: /\bsterling\s+bank\b|^sterling$/, logo: LOGOS.sterlingBank },
  { pattern: /\bsuntrust\b|\bsun\s+trust\b/, logo: LOGOS.suntrustBank },
  { pattern: /\btitan\s+trust\b|\btitan\s+bank\b/, logo: LOGOS.titanTrustBank },
  { pattern: /\bunion\s+bank\b|^union$/, logo: LOGOS.unionBank },
  { pattern: /\bunited\s+bank\s+for\s+africa\b|\buba\b/, logo: LOGOS.uba },
  { pattern: /\bunity\s+bank\b|^unity$/, logo: LOGOS.unityBank },
  { pattern: /\bwema\s+bank\b|^wema$/, logo: LOGOS.wemaBank },
  { pattern: /\bzenith\s+bank\b|^zenith$/, logo: LOGOS.zenithBank },
  { pattern: /\balpha\s+morgan\b/, logo: LOGOS.alphaMorganBank },

  // Non-Interest & Merchant Banks
  { pattern: /\bjaiz\s+bank\b|^jaiz$/, logo: LOGOS.jaizBank },
  { pattern: /\btaj\s*bank\b|\btaj\s+bank\b|^taj$/, logo: LOGOS.tajBank },
  { pattern: /\blotus\s+bank\b|^lotus$/, logo: LOGOS.lotusBank },
  { pattern: /\balternative\s+bank\b/, logo: LOGOS.alternativeBank },
  { pattern: /\bcoronation\s+(?:merchant|bank)\b|^coronation$/, logo: LOGOS.coronationMerchantBank },
  { pattern: /\bfsdh\b/, logo: LOGOS.fsdhMerchantBank },
  { pattern: /\bgreenwich\s+(?:merchant|bank)\b|^greenwich$/, logo: LOGOS.greenwichMerchantBank },
  { pattern: /\bnova\s+(?:merchant|bank)\b|^nova$/, logo: LOGOS.novaMerchantBank },
  { pattern: /\brand\s+merchant\b|\brmb\b/, logo: LOGOS.randMerchantBank },

  // Additional Major MFBs & Mortgage Banks
  { pattern: /\b9japay\b/, logo: LOGOS.nineJaPayMfb },
  { pattern: /\babbey\s+(?:mortgage|building)\b|^abbey$/, logo: LOGOS.abbeyMortgageBank },
  { pattern: /\baella\b/, logo: LOGOS.aellaMfb },
  { pattern: /\baku\s+(?:mfb|microfinance)\b/, logo: LOGOS.akuMfb },
  { pattern: /\baso\s+savings\b|\basosavings\b/, logo: LOGOS.asoSavings },
  { pattern: /\bbankit\b/, logo: LOGOS.bankitMfb },
  { pattern: /\bbaobab\b/, logo: LOGOS.baobabMfb },
  { pattern: /\bbellbank\b|\bbell\s+bank\b/, logo: LOGOS.bellbankMfb },
  { pattern: /\bbowen\b/, logo: LOGOS.bowenMfb },
  { pattern: /\bcashconnect\b|\bcash\s+connect\b/, logo: LOGOS.cashconnectMfb },
  { pattern: /\bcemcs\b/, logo: LOGOS.cemcsMfb },
  { pattern: /\bcorestep\b/, logo: LOGOS.corestepMfb },
  { pattern: /\bekondo\b/, logo: LOGOS.ekondoMfb },
  { pattern: /\bfirmus\b/, logo: LOGOS.firmusMfb },
  { pattern: /\bgrooming\b/, logo: LOGOS.groomingMfb },
  { pattern: /\bhasal\b/, logo: LOGOS.hasalMfb },
  { pattern: /\binfinity\s+(?:mfb|microfinance)\b/, logo: LOGOS.infinityMfb },
  { pattern: /\blinks\s+(?:mfb|microfinance)\b/, logo: LOGOS.linksMfb },
  { pattern: /\bliving\s*trust\b/, logo: LOGOS.livingtrustMortgage },
  { pattern: /\bloma\s+(?:mfb|microfinance)\b/, logo: LOGOS.lomaMfb },
  { pattern: /\bmayfresh\b/, logo: LOGOS.mayfreshMortgage },
  { pattern: /\bnirsal\b/, logo: LOGOS.nirsalMfb },
  { pattern: /\bnpf\b/, logo: LOGOS.npfMfb },
  { pattern: /\bpersonal\s+trust\b/, logo: LOGOS.personalTrustMfb },
  { pattern: /\bpetra\s+(?:mfb|microfinance|mircofinance)\b|^petra$/, logo: LOGOS.petraMfb },
  { pattern: /\bplatinum\s+mortgage\b/, logo: LOGOS.platinumMortgage },
  { pattern: /\bprospa\b/, logo: LOGOS.prospaCapitalMfb },
  { pattern: /\bquickfund\b|\bquick\s+fund\b/, logo: LOGOS.quickfundMfb },
  { pattern: /\brehoboth\b/, logo: LOGOS.rehobothMfb },
  { pattern: /\bstanford\b/, logo: LOGOS.stanfordMfb },
  { pattern: /\bstellas\b/, logo: LOGOS.stellasMfb },
  { pattern: /\btangerine\b/, logo: LOGOS.tangerineMoney },
  { pattern: /\buhuru\b/, logo: LOGOS.uhuruMfb },
  { pattern: /\bunical\b/, logo: LOGOS.unicalMfb },
  { pattern: /\bunilag\b/, logo: LOGOS.unilagMfb },
  { pattern: /\bwaya\b/, logo: LOGOS.wayaMfb },
];

function normalizeBankName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Validates an external API-supplied logo URL.
 * Strictly allows `https://` URLs with a valid public hostname and no embedded credentials.
 * Rejects `http:`, `javascript:`, `data:`, `blob:`, relative paths, or malformed strings.
 */
export function sanitizeApiLogoUrl(url?: string | null): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed || /[\s\u0000-\u001F\u007F]/.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || !host.includes(".")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Resolves the best logo URL for a Nigerian bank or fintech institution.
 *
 * Priority:
 *  1. Valid `https://` URL from `apiLogoUrl`
 *  2. Exact bank code match in `BANK_LOGO_BY_CODE`
 *  3. Normalized bank-name alias match in `BANK_LOGO_MATCHERS`
 *  4. `null` when unknown
 */
export function resolveBankLogo(options: {
  code?: string | null;
  name?: string | null;
  apiLogoUrl?: string | null;
}): string | null {
  if (!options) return null;

  // Priority 1: Sanitized external API logo URL
  const safeApiUrl = sanitizeApiLogoUrl(options.apiLogoUrl);
  if (safeApiUrl) return safeApiUrl;

  // Priority 2: Exact CBN / Flutterwave / NIBSS / Paystack bank code
  if (typeof options.code === "string") {
    const normalizedCode = options.code.trim().toUpperCase();
    if (normalizedCode && Object.prototype.hasOwnProperty.call(BANK_LOGO_BY_CODE, normalizedCode)) {
      return BANK_LOGO_BY_CODE[normalizedCode];
    }
  }

  // Priority 3: Normalized bank-name keyword/alias matching
  if (typeof options.name === "string") {
    const normalizedName = normalizeBankName(options.name);
    if (normalizedName) {
      for (const matcher of BANK_LOGO_MATCHERS) {
        if (matcher.pattern.test(normalizedName)) {
          return matcher.logo;
        }
      }
    }
  }

  return null;
}
