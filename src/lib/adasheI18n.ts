import { useCallback, useEffect, useState } from "react";
import type { AdasheFrequency, AdashePayoutOrderMode } from "@/services/supabase/adasheService";

export type AdasheLanguageCode = "en" | "ha" | "yo" | "ig" | "pcm";

export type AdasheViralTemplateId =
  | "december_japa"
  | "remember_god"
  | "no_stories"
  | "no_police"
  | "receipts_only";

export interface AdasheViralFlyerCopy {
  kicker: string;
  memeHook: string;
  memeSub: string;
  shieldBadge: string;
  punchline: string;
  brandCta: string;
  excuses?: [string, string];
}

export interface AdasheLanguageMeta {
  code: AdasheLanguageCode;
  nativeName: string;
  englishName: string;
  culturalTerm: string;
  regionTag: string;
  shortBadge: string;
  proverb: string;
}

export const ADASHE_LANGUAGES: AdasheLanguageMeta[] = [
  {
    code: "en",
    nativeName: "English",
    englishName: "English",
    culturalTerm: "Adashe",
    regionTag: "Standard · All Nigeria",
    shortBadge: "EN",
    proverb: "Save together, collect in turns.",
  },
  {
    code: "ha",
    nativeName: "Hausa",
    englishName: "Hausa",
    culturalTerm: "Adashe",
    regionTag: "Arewa · Northern Nigeria",
    shortBadge: "HA",
    proverb: "Zubin kuɗi tare, kwasar adashe bisa adalci.",
  },
  {
    code: "yo",
    nativeName: "Yorùbá",
    englishName: "Yoruba",
    culturalTerm: "Àjọ / Ẹ̀sùsù",
    regionTag: "Southwest Nigeria",
    shortBadge: "YO",
    proverb: "Àjọṣepọ̀ ni agbára — ìdáwó àti ìkó-owó ní ìfọ̀kànbalẹ̀.",
  },
  {
    code: "ig",
    nativeName: "Igbo",
    englishName: "Igbo",
    culturalTerm: "Ịsụsụ / Esusu",
    regionTag: "Southeast Nigeria",
    shortBadge: "IG",
    proverb: "Ìgwè bụ ike — ịtụ ụtụ na nnweta ego n'usoro.",
  },
  {
    code: "pcm",
    nativeName: "Naija Pidgin",
    englishName: "Nigerian Pidgin",
    culturalTerm: "Ajo / Adashe",
    regionTag: "Pan-Nigerian Everyday",
    shortBadge: "PCM",
    proverb: "Everybody drop hand, one person collect full pot every round.",
  },
];

export interface AdasheStrings {
  term: string;
  termPlural: string;
  organizerRole: string;
  privateLabel: string;
  backToGroups: string;
  languageLabel: string;
  // Status labels
  statusForming: (joined: number, limit: number) => string;
  statusVotingSchedule: string;
  statusRound: (current: number, total: number) => string;
  statusPaused: string;
  statusCompleted: string;
  statusCancelled: string;
  // Hero
  potEachRoundZeroFee: string;
  potEachRoundWithFee: (feeLabel: string) => string;
  eachPersonPays: string;
  peopleWord: string;
  winnerGets: string;
  netWord: string;
  yourTurnLabel: string;
  turnOf: (pos: number, total: number) => string;
  waitingToJoin: (joined: number, limit: number, startDate: string) => string;
  allJoinedVote: (limit: number) => string;
  nextToCollect: string;
  dueLabel: string;
  paidCountLabel: (paid: number, total: number) => string;
  completedBanner: (netFormatted: string, limit: number) => string;
  pausedBanner: string;
  cancelledBanner: string;
  youPaidRound: (round: number) => string;
  receiptLabel: string;
  payRoundButton: (round: number, amountFormatted: string) => string;
  shareInviteLink: string;
  promoFlyerShort: string;
  designPromoFlyer: string;
  voteOnTurnOrder: string;
  fundWallet: (balanceFormatted: string) => string;
  // Tabs
  tabTurns: string;
  tabVotesRules: string;
  tabHistory: string;
  // Forming Card
  everyoneInTitle: string;
  spotsFilledTitle: (filled: number, total: number) => string;
  everyoneInSubtitle: string;
  inviteMoreSubtitle: (remaining: number) => string;
  copyInviteLink: string;
  waitingApprovalHeading: (count: number) => string;
  bvnVerifiedRequested: string;
  approve: string;
  decline: string;
  joinedMembersHeading: (count: number) => string;
  // Turns Tab
  whoHasPaidTitle: string;
  collectedLabel: string;
  ofWord: string;
  collectsThisRound: string;
  paidStatus: string;
  waitingStatus: string;
  payNow: string;
  turnOrderTitle: string;
  turnOrderEmpty: (limit: number) => string;
  turnOrderVotingHint: string;
  fairRandomDrawBadge: string;
  yourTurnChip: string;
  collectedStatus: string;
  collectingStatus: (paid: number, total: number) => string;
  upcomingStatus: string;
  refundedStatus: string;
  swapTurnButton: string;
  // Governance Tab
  circleRulesTitle: string;
  circleRulesSubtitle: string;
  noOpenVotesTitle: string;
  noOpenVotesSubtitle: string;
  openVotesHeading: (count: number) => string;
  pastVotesHeading: (count: number) => string;
  potAndPayoutFee: string;
  turnOrderAndDuration: string;
  gracePeriodLabel: string;
  graceHoursDetail: (hours: number) => string;
  // History Tab
  permanentRecordTitle: string;
  permanentRecordSubtitle: string;
  exportSchedulePdf: string;
  completedPayoutsHeading: (count: number) => string;
  currentRoundReceiptsHeading: (count: number) => string;
  // Invite Preview Card
  spotsLeftText: (left: number) => string;
  fullText: string;
  summaryFormula: (
    members: number,
    amountFormatted: string,
    freqAdverb: string,
    netFormatted: string,
    duration: string
  ) => string;
  potPerRoundLabel: string;
  scheduleAndGraceLabel: string;
  payoutFeeLabel: string;
  freeWalletPayout: string;
  // Create Group (Adashe Step 1 & 2)
  createAdasheTitle: string;
  createAdasheSubtitle: string;
  howYourCircleWorks: string;
  amountPerPersonLabel: string;
  numberOfPeopleLabel: string;
  howOftenLabel: string;
  firstRoundDueLabel: string;
  turnsAndSafetyTitle: string;
  turnsAndSafetySubtitle: string;
  whoCollectsFirstLabel: string;
  // Frequency & Order Mode
  frequencyLabel: (freq: AdasheFrequency) => string;
  frequencyAdverb: (freq: AdasheFrequency) => string;
  payoutOrderLabel: (mode: AdashePayoutOrderMode) => string;
  // Flyer Studio Localized Strings
  flyerStudioTitle: string;
  flyerStudioDesc: string;
  flyerHeadlines: string[];
  flyerEachPersonPays: string;
  flyerCircleSize: string;
  flyerTurnOrder: string;
  flyerFirstRoundDue: string;
  flyerWinnerCollectsNet: string;
  flyerWinnerCollectsFree: string;
  flyerTrustHeading: string;
  flyerTrustLine1: string;
  flyerTrustLine2: string;
  flyerTrustLine3: string;
  flyerJoinNow: string;
  flyerSpotsLeftBadge: (left: number, limit: number) => string;
  flyerHostedBy: (name: string) => string;
  flyerSoon: string;
  flyerHeroSubWithFee: (grossFormatted: string, feePercent: number) => string;
  flyerHeroSubFree: (members: number, amountFormatted: string) => string;
  flyerGraceShort: (hours: number) => string;
  flyerJoinLinkLabel: string;
  flyerFooterTagline: string;
  flyerBrandTitle: string;
  flyerBrandHeadline: string;
  flyerBrandCtaSub: string;
  flyerSpotsProgress: (filled: number, total: number) => string;
  flyerViralPacks: Record<AdasheViralTemplateId, AdasheViralFlyerCopy>;
  // Landing Interactive Preview
  landingTagline: string;
  landingPitch: string;
}

const DICTIONARY: Record<AdasheLanguageCode, AdasheStrings> = {
  en: {
    term: "Adashe",
    termPlural: "Adashe Circles",
    organizerRole: "Organizer",
    privateLabel: "Private",
    backToGroups: "My groups",
    languageLabel: "Language",
    statusForming: (j, l) => `Forming · ${j} of ${l} joined`,
    statusVotingSchedule: "Voting on Turn Order",
    statusRound: (c, t) => `Round ${c} of ${t}`,
    statusPaused: "Paused",
    statusCompleted: "Completed ✓",
    statusCancelled: "Cancelled",
    potEachRoundZeroFee: "Full pot each round (0% payout fee)",
    potEachRoundWithFee: (feeLabel) => `Pot each round · ${feeLabel}`,
    eachPersonPays: "Each person pays",
    peopleWord: "people",
    winnerGets: "Recipient gets",
    netWord: "net",
    yourTurnLabel: "Your Turn",
    turnOf: (p, t) => `#${p} of ${t}`,
    waitingToJoin: (j, l, d) =>
      `Waiting for everyone to join: ${j} of ${l} people in · First round due ${d}.`,
    allJoinedVote: (l) =>
      `All ${l} people joined! Vote on the proposed turn order to begin Round 1.`,
    nextToCollect: "Next to collect:",
    dueLabel: "Due",
    paidCountLabel: (p, t) => `${p}/${t} paid`,
    completedBanner: (net, l) =>
      `Every member collected their ${net} payout! All ${l} rounds are complete.`,
    pausedBanner:
      "This circle is paused by member vote. Open Votes & Rules to resume when ready.",
    cancelledBanner: "This circle has been cancelled.",
    youPaidRound: (r) => `✓ You paid Round ${r}`,
    receiptLabel: "Receipt",
    payRoundButton: (r, amt) => `Pay Round ${r} · ${amt}`,
    shareInviteLink: "Share Invite Link",
    promoFlyerShort: "Promo Flyer",
    designPromoFlyer: "Design Promo Flyer",
    voteOnTurnOrder: "Vote on Turn Order",
    fundWallet: (bal) => `Fund Wallet (${bal})`,
    tabTurns: "Turns",
    tabVotesRules: "Votes & Rules",
    tabHistory: "History",
    everyoneInTitle: "Everyone is in — ready to start!",
    spotsFilledTitle: (f, t) => `${f} of ${t} spots filled`,
    everyoneInSubtitle: "All members joined. Set turns to open Round 1.",
    inviteMoreSubtitle: (rem) =>
      `Invite ${rem} more trusted ${rem === 1 ? "person" : "people"} to begin Round 1.`,
    copyInviteLink: "Copy Invite Link",
    waitingApprovalHeading: (c) => `Waiting for your approval (${c})`,
    bvnVerifiedRequested: "BVN verified · Requested to join",
    approve: "Approve",
    decline: "Decline",
    joinedMembersHeading: (c) => `Joined members (${c})`,
    whoHasPaidTitle: "Who has paid this round?",
    collectedLabel: "Collected:",
    ofWord: "of",
    collectsThisRound: "Collects this round",
    paidStatus: "Paid",
    waitingStatus: "Waiting",
    payNow: "Pay now",
    turnOrderTitle: "Turn Order",
    turnOrderEmpty: (l) =>
      `Once all spots are filled and the organizer starts the circle, every member’s turn #1 to #${l} will be locked here.`,
    turnOrderVotingHint:
      "A proposed turn order is up for member vote — check the Votes & Rules tab to approve it!",
    fairRandomDrawBadge: "Fair Random Draw",
    yourTurnChip: "Your turn",
    collectedStatus: "Collected",
    collectingStatus: (p, t) => `Collecting (${p}/${t})`,
    upcomingStatus: "Upcoming",
    refundedStatus: "Refunded",
    swapTurnButton: "Swap turn",
    circleRulesTitle: "Circle Rules",
    circleRulesSubtitle: "Plain-English rules protecting everyone’s money",
    noOpenVotesTitle: "No open votes right now",
    noOpenVotesSubtitle:
      "Turn swaps, due date extensions, and circle decisions will show up here when proposed.",
    openVotesHeading: (c) => `Open votes (${c})`,
    pastVotesHeading: (c) => `Past votes (${c})`,
    potAndPayoutFee: "Pot & payout fee",
    turnOrderAndDuration: "Turn order & duration",
    gracePeriodLabel: "Grace period",
    graceHoursDetail: (h) => `${h} hours after each due date`,
    permanentRecordTitle: "Permanent circle record",
    permanentRecordSubtitle:
      "Every turn draw, round payment, payout, and swap is locked permanently and visible to all members.",
    exportSchedulePdf: "Export Schedule PDF",
    completedPayoutsHeading: (c) => `Completed pot payouts (${c})`,
    currentRoundReceiptsHeading: (c) => `Current round receipts (${c})`,
    spotsLeftText: (l) => `(${l} left)`,
    fullText: "(Full)",
    summaryFormula: (m, amt, adv, net, dur) =>
      `${m} people pay ${amt} ${adv} → 1 person gets ${net} each round for ${dur}.`,
    potPerRoundLabel: "Pot per round",
    scheduleAndGraceLabel: "Schedule & grace",
    payoutFeeLabel: "Payout fee",
    freeWalletPayout: "0% (Free wallet payout)",
    createAdasheTitle: "Set up your Adashe circle",
    createAdasheSubtitle:
      "Everyone pays the same amount each round, and one person collects the whole pot.",
    howYourCircleWorks: "How your circle works",
    amountPerPersonLabel: "Amount per person",
    numberOfPeopleLabel: "Number of people",
    howOftenLabel: "How often?",
    firstRoundDueLabel: "First round due date",
    turnsAndSafetyTitle: "Turns & circle safety",
    turnsAndSafetySubtitle:
      "Pick how turns are decided and review your circle before creating it.",
    whoCollectsFirstLabel: "Who collects first?",
    frequencyLabel: (f) =>
      f === "weekly" ? "Weekly" : f === "biweekly" ? "Every 2 Weeks" : "Monthly",
    frequencyAdverb: (f) =>
      f === "weekly" ? "every week" : f === "biweekly" ? "every 2 weeks" : "every month",
    payoutOrderLabel: (m) =>
      m === "random_draw"
        ? "Fair Random Draw"
        : m === "join_order"
          ? "First-Come First-Served"
          : "Group Votes on Order",
    flyerStudioTitle: "Adashe Promo Flyer Studio",
    flyerStudioDesc:
      "Create a ready-to-post flyer to attract trusted members on WhatsApp Status, Instagram, or print.",
    flyerHeadlines: [
      "LIMITED SPOTS OPEN",
      "JOIN OUR ADASHE CIRCLE",
      "SAVE TOGETHER · COLLECT BIG",
      "TRUSTED AJO / ESUSU CIRCLE",
      "NEW SAVINGS CIRCLE STARTING",
    ],
    flyerEachPersonPays: "EACH PERSON PAYS",
    flyerCircleSize: "CIRCLE SIZE",
    flyerTurnOrder: "TURN ORDER",
    flyerFirstRoundDue: "FIRST ROUND DUE",
    flyerWinnerCollectsNet: "EACH MEMBER COLLECTS (NET PAYOUT)",
    flyerWinnerCollectsFree: "EACH MEMBER COLLECTS (0% PAYOUT FEE)",
    flyerTrustHeading: "WHY MEMBERS TRUST THIS CIRCLE",
    flyerTrustLine1: "✓ Every member verifies their 11-digit BVN before joining",
    flyerTrustLine2: "✓ In-app wallet payments — instant automated pot payout",
    flyerTrustLine3: "✓ Locked turn schedule & democratic member voting",
    flyerJoinNow: "JOIN NOW →",
    flyerSpotsLeftBadge: (left, limit) => `${left} OF ${limit} SPOTS LEFT`,
    flyerHostedBy: (name) => `Hosted by ${name}  ·  BVN-Verified Private Circle`,
    flyerSoon: "Soon",
    flyerHeroSubWithFee: (gross, feePct) =>
      `Gross pot ${gross} · ${feePct}% fee · Auto-paid to wallet`,
    flyerHeroSubFree: (members, amt) =>
      `${members} members × ${amt} · Auto-paid to wallet`,
    flyerGraceShort: (h) => `${h}h grace`,
    flyerJoinLinkLabel: "JOIN LINK",
    flyerFooterTagline: "Save together. Decide together.",
    flyerBrandTitle: "CollectiPay Adashe",
    flyerBrandHeadline: "SAFE DIGITAL ADASHE",
    flyerBrandCtaSub: "1st circle free · 2–20 BVN-verified members",
    flyerSpotsProgress: (filled, total) => `${filled}/${total} spots filled`,
    flyerViralPacks: {
      december_japa: {
        kicker: "DECEMBER ALERT 🚨",
        memeHook:
          "Somewhere in Nigeria right now, someone is planning to run away with December contribution money.",
        memeSub: "Remember God o 😂",
        shieldBadge: "NOT IN THIS CIRCLE · BVN LOCKED",
        punchline:
          "Every member is BVN-verified. Full pot auto-pays straight to wallet the second the last person pays.",
        brandCta: "START SAFE ADASHE FREE →",
      },
      remember_god: {
        kicker: "FAITH + SECURITY 🛡️",
        memeHook:
          "Still begging your collector to 'Remember God' before payout day?",
        memeSub: "Prayer works o — BVN + Auto-Payout works even faster! 😂",
        shieldBadge: "BVN · LOCKED TURNS · AUTO-PAY",
        punchline:
          "No middleman holding cash. Locked turn order, group votes, and instant wallet settlement every round.",
        brandCta: "LOCK YOUR CIRCLE NOW →",
      },
      no_stories: {
        kicker: "ZERO EXCUSES ZONE 📵",
        memeHook:
          "Tired of 'My phone fell in water' or 'Bank network is bad' every single payout day?",
        memeSub: "No more disappearing collectors 😂",
        shieldBadge: "AUTOMATED WALLET PAYOUT",
        punchline:
          "When all members pay, CollectiPay credits this round’s recipient automatically — no manual transfer needed.",
        brandCta: "END PAYOUT STORIES →",
        excuses: ["My phone fell in water 📵", "Bank network is bad 📶"],
      },
      no_police: {
        kicker: "PEACE OF MIND ONLY 🕊️",
        memeHook:
          "Spend your December pot with family — not chasing your collector to the police station!",
        memeSub: "Save your blood pressure this year 😂",
        shieldBadge: "BVN · GROUP RULES · FULL AUDIT",
        punchline:
          "Private invite-only circles, verified identities, and permanent records keep every naira accountable.",
        brandCta: "SAVE IN PEACE FREE →",
      },
      receipts_only: {
        kicker: "RECEIPTS, NOT DRAMA 🧾",
        memeHook:
          "Stop scrolling 400 WhatsApp voice notes trying to prove who paid Round 3!",
        memeSub: "No more 'I sent it last Tuesday' debates 😂",
        shieldBadge: "INSTANT VERIFIED RECEIPTS",
        punchline:
          "Live paid-member tracker, downloadable PDF schedule, and permanent receipts for every kobo.",
        brandCta: "UPGRADE YOUR CIRCLE →",
      },
    },
    landingTagline: "Digital Rotational Savings · Built for Trust",
    landingPitch:
      "Run trusted Adashe circles with 2–20 BVN-verified members. Automated wallet payouts, Fair Random Draw, democratic member voting, and built-in promo flyers.",
  },

  ha: {
    term: "Adashe",
    termPlural: "Ƙungiyoyin Adashe",
    organizerRole: "Uwar / Uban Adashe",
    privateLabel: "Na Sirri",
    backToGroups: "Ƙungiyoyina",
    languageLabel: "Harshe",
    statusForming: (j, l) => `Ana Taruwa · Mutum ${j} cikin ${l}`,
    statusVotingSchedule: "Ana Ƙuri'ar Layi",
    statusRound: (c, t) => `Zagaye na ${c} cikin ${t}`,
    statusPaused: "An Dakatar",
    statusCompleted: "An Kammala ✓",
    statusCancelled: "An Soke",
    potEachRoundZeroFee: "Jimlar kwasar adashe a kowane zagaye (0% caji)",
    potEachRoundWithFee: (feeLabel) => `Kwasar adashe a kowane zagaye · ${feeLabel}`,
    eachPersonPays: "Zubin kowane mutum",
    peopleWord: "mutane",
    winnerGets: "Mai kwasa zai karɓa",
    netWord: "tsantsa",
    yourTurnLabel: "Layinka / Layinki",
    turnOf: (p, t) => `Na #${p} cikin ${t}`,
    waitingToJoin: (j, l, d) =>
      `Ana jiran kowa ya shiga: mutum ${j} cikin ${l} sun shiga · Zagaye na 1 zai fara ${d}.`,
    allJoinedVote: (l) =>
      `Duk mutum ${l} sun cika! Ku jefa ƙuri'a kan tsarin layin kwasa don fara Zagaye na 1.`,
    nextToCollect: "Wanda zai kwashe a wannan zagayen:",
    dueLabel: "Ranar biya",
    paidCountLabel: (p, t) => `${p}/${t} sun biya`,
    completedBanner: (net, l) =>
      `Kowane ɗan adashe ya kwashe ${net}! Duk zagaye ${l} sun kammala lafiya.`,
    pausedBanner:
      "An dakatar da wannan adashen bisa ƙuri'ar mambobi. Buɗe Ƙuri'a & Ƙa'idoji don ci gaba.",
    cancelledBanner: "An soke wannan adashen.",
    youPaidRound: (r) => `✓ Ka/Kin biya Zubin Zagaye na ${r}`,
    receiptLabel: "Rasiti",
    payRoundButton: (r, amt) => `Biya Zagaye na ${r} · ${amt}`,
    shareInviteLink: "Tura Hanyar Gayyata",
    promoFlyerShort: "Fostar Talla",
    designPromoFlyer: "Ƙirƙiri Fostar Talla",
    voteOnTurnOrder: "Jefa Ƙuri'ar Layi",
    fundWallet: (bal) => `Sa Kuɗi a Walat (${bal})`,
    tabTurns: "Zagaye & Layi",
    tabVotesRules: "Ƙuri'a & Ƙa'idoji",
    tabHistory: "Tarihi",
    everyoneInTitle: "Kowa ya cika — an shirya farawa!",
    spotsFilledTitle: (f, t) => `Mutum ${f} cikin ${t} sun shiga`,
    everyoneInSubtitle: "Duk 'yan adashe sun shiga. Saita tsarin layi don buɗe Zagaye na 1.",
    inviteMoreSubtitle: (rem) =>
      rem === 1
        ? "Gayyaci ƙarin amintaccen mutum 1 don fara Zagaye na 1."
        : `Gayyaci ƙarin amintattun mutane ${rem} don fara Zagaye na 1.`,
    copyInviteLink: "Kwafi Hanyar Gayyata",
    waitingApprovalHeading: (c) => `Masu jiran amincewarka (${c})`,
    bvnVerifiedRequested: "An tabbatar da BVN · Neman shiga",
    approve: "Amince",
    decline: "Ƙi",
    joinedMembersHeading: (c) => `'Yan Adashe da suka shiga (${c})`,
    whoHasPaidTitle: "Waɗanda suka biya zubin wannan zagayen",
    collectedLabel: "An tara:",
    ofWord: "cikin",
    collectsThisRound: "Zai kwashe a wannan zagayen",
    paidStatus: "An biya",
    waitingStatus: "Ana jira",
    payNow: "Biya yanzu",
    turnOrderTitle: "Tsarin Layin Kwasar Adashe",
    turnOrderEmpty: (l) =>
      `Da zarar gurbi ya cika kuma an fara adashen, za a kulle layin kowa daga #1 zuwa #${l} a nan.`,
    turnOrderVotingHint:
      "An gabatar da tsarin layi don ƙuri'a — duba shafin Ƙuri'a & Ƙa'idoji don amincewa!",
    fairRandomDrawBadge: "Zaɓen Ƙuri'a ta Adalci",
    yourTurnChip: "Layinka/ki",
    collectedStatus: "Ya/Ta Kwashe",
    collectingStatus: (p, t) => `Ana tarawa (${p}/${t})`,
    upcomingStatus: "Na gaba",
    refundedStatus: "An maida kuɗi",
    swapTurnButton: "Musanya layi",
    circleRulesTitle: "Ƙa'idojin Adashe",
    circleRulesSubtitle: "Ƙa'idoji masu sauƙi da ke kare kuɗin kowa",
    noOpenVotesTitle: "Babu buɗaɗɗiyar ƙuri'a yanzu",
    noOpenVotesSubtitle:
      "Musayar layi, ƙarin lokaci, ko dakatar da adashe za su bayyana a nan idan an gabatar.",
    openVotesHeading: (c) => `Buɗaɗɗun ƙuri'u (${c})`,
    pastVotesHeading: (c) => `Ƙuri'un da suka wuce (${c})`,
    potAndPayoutFee: "Kwasar adashe & caji",
    turnOrderAndDuration: "Tsarin layi & tsawon lokaci",
    gracePeriodLabel: "Ƙarin lokacin jinkiri",
    graceHoursDetail: (h) => `Sa'o'i ${h} bayan ranar biya`,
    permanentRecordTitle: "Tarihin adashe na dindindin",
    permanentRecordSubtitle:
      "Duk zaɓen ƙuri'a, zubin kuɗi, kwasar adashe, da musayar layi ana adana su ga kowa.",
    exportSchedulePdf: "Sauke Jadawalin PDF",
    completedPayoutsHeading: (c) => `Kwasar adashe da aka kammala (${c})`,
    currentRoundReceiptsHeading: (c) => `Rasitocin wannan zagayen (${c})`,
    spotsLeftText: (l) => (l === 1 ? "(Gurbi 1 ya rage)" : `(Gurabe ${l} sun rage)`),
    fullText: "(Ya cika)",
    summaryFormula: (m, amt, adv, net, dur) =>
      `Mutum ${m} za su zuba ${amt} ${adv} → mutum 1 zai kwashe ${net} a kowane zagaye na tsawon ${dur}.`,
    potPerRoundLabel: "Jimlar kwasar zagaye",
    scheduleAndGraceLabel: "Lokaci & jinkiri",
    payoutFeeLabel: "Cajin kwasa",
    freeWalletPayout: "0% (Kyauta zuwa walat)",
    createAdasheTitle: "Buɗe Ƙungiyar Adashe",
    createAdasheSubtitle:
      "Kowa zai zuba adadin kuɗi iri ɗaya a kowane zagaye, mutum ɗaya ya kwashe duka.",
    howYourCircleWorks: "Yadda adashen zai gudana",
    amountPerPersonLabel: "Zubin kowane mutum",
    numberOfPeopleLabel: "Yawan 'yan adashe",
    howOftenLabel: "Sau nawa ake zubi?",
    firstRoundDueLabel: "Ranar zubin zagaye na farko",
    turnsAndSafetyTitle: "Tsarin layi & tsaron kuɗi",
    turnsAndSafetySubtitle:
      "Zaɓi yadda za a raba layin kwasar adashe, sannan a duba komai kafin buɗewa.",
    whoCollectsFirstLabel: "Wa zai fara kwasa?",
    frequencyLabel: (f) =>
      f === "weekly" ? "Mako-mako" : f === "biweekly" ? "Kowane Mako 2" : "Wata-wata",
    frequencyAdverb: (f) =>
      f === "weekly" ? "kowane mako" : f === "biweekly" ? "kowane mako 2" : "kowane wata",
    payoutOrderLabel: (m) =>
      m === "random_draw"
        ? "Zaɓen Ƙuri'a (Adalci)"
        : m === "join_order"
          ? "Tsarin Shiga"
          : "Ƙuri'ar 'Yan Adashe",
    flyerStudioTitle: "Ƙirƙirar Fostar Tallan Adashe",
    flyerStudioDesc:
      "Ƙirƙiri kyakkyawar fostar talla don jawo amintattun 'yan adashe a WhatsApp Status, Instagram, ko bugawa.",
    flyerHeadlines: [
      "GAYYATAR SHIGA ADASHE",
      "GURABE KAƊAN SUKA RAGE",
      "MU TARA KUƊI TARE",
      "AMINTACCEN ADASHE",
      "SABON ZAGAYEN ADASHE",
    ],
    flyerEachPersonPays: "ZUBIN KOWANE MUTUM",
    flyerCircleSize: "YAWAN 'YAN ADASHE",
    flyerTurnOrder: "TSARIN LAYI",
    flyerFirstRoundDue: "ZAGAYEN FARKO",
    flyerWinnerCollectsNet: "KWASAR ADASHE (TSANTSA ZUWA WALAT)",
    flyerWinnerCollectsFree: "KWASAR ADASHE (0% CAJI)",
    flyerTrustHeading: "DALILIN AMINCEWA DA WANNAN ADASHEN",
    flyerTrustLine1: "✓ Kowane ɗan adashe yana tabbatar da BVN kafin shiga",
    flyerTrustLine2: "✓ Biya ta walat — ana tura kuɗin kwasa kai tsaye da zarar kowa ya biya",
    flyerTrustLine3: "✓ Kulle tsarin layi & ƙuri'ar mambobi kan kowace shawara",
    flyerJoinNow: "SHIGA YANZU →",
    flyerSpotsLeftBadge: (left, limit) =>
      left === 1 ? `GURBI 1 CIKIN ${limit} YA RAGE` : `GURABE ${left} CIKIN ${limit} SUN RAGE`,
    flyerHostedBy: (name) => `Uwar/Uban Adashe: ${name}  ·  Ƙungiyar Sirri Mai BVN`,
    flyerSoon: "Nan ba da daɗewa ba",
    flyerHeroSubWithFee: (gross, feePct) =>
      `Jimla ${gross} · ${feePct}% caji · Kai tsaye zuwa walat`,
    flyerHeroSubFree: (members, amt) =>
      `Mutum ${members} × ${amt} · Biya kai tsaye zuwa walat`,
    flyerGraceShort: (h) => `Jinkirin sa'a ${h}`,
    flyerJoinLinkLabel: "HANYAR SHIGA",
    flyerFooterTagline: "Tara kuɗi tare. Yanke shawara tare.",
    flyerBrandTitle: "Adashen CollectiPay",
    flyerBrandHeadline: "AMINTACCEN ADASHEN ZAMANI",
    flyerBrandCtaSub: "Adashe na farko kyauta · Mutum 2–20 masu BVN",
    flyerSpotsProgress: (filled, total) => `Mutum ${filled}/${total} sun shiga`,
    flyerViralPacks: {
      december_japa: {
        kicker: "GARGAƊIN DISAMBA 🚨",
        memeHook:
          "A wani wuri a Najeriya yanzu, wani yana shirin gudu da kuɗin adashen mutane a wannan Disambar.",
        memeSub: "Ku ji tsoron Allah o 😂",
        shieldBadge: "BA A WANNAN ADASHEN BA · BVN",
        punchline:
          "Kowane ɗan adashe yana da BVN. Da zarar kowa ya zuba, kuɗin kwasa na shiga walat kai tsaye.",
        brandCta: "BUƊE AMINTACCEN ADASHE →",
      },
      remember_god: {
        kicker: "ADDU'A + TSARO 🛡️",
        memeHook:
          "Har yanzu ana roƙon uwar adashe ta 'ji tsoron Allah' kafin ranar kwasa?",
        memeSub: "Addu'a tana da kyau — BVN da biya kai tsaye sun fi kwanciyar hankali! 😂",
        shieldBadge: "BVN · KULLA LAYI · BIYA KAI TSAYE",
        punchline:
          "Babu ajiyar kuɗi a hannun wani. Kowane zagaye ana tura kuɗi zuwa walat kai tsaye da rasiti.",
        brandCta: "KARE ADASHENKU YANZU →",
      },
      no_stories: {
        kicker: "BABU ZANCEN UZURI 📵",
        memeHook:
          "Kun gaji da jin 'Wayata ta faɗa ruwa' ko 'Babu sabis a banki' duk ranar kwasar adashe?",
        memeSub: "An daina labarin banza 😂",
        shieldBadge: "BIYA KAI TSAYE ZUWA WALAT",
        punchline:
          "Da zarar kowa ya zuba kuɗinsa, CollectiPay zai tura jimlar adashe zuwa walat ɗin mai kwasa kai tsaye.",
        brandCta: "DAINA JIN UZURI YANZU →",
        excuses: ["Wayata ta faɗa ruwa 📵", "Babu sabis a banki 📶"],
      },
      no_police: {
        kicker: "KWANCIYAR HANKALI 🕊️",
        memeHook:
          "Ku ci kuɗin adashenku na Disamba cikin nishaɗi — ba bin mai karɓa zuwa ofishin 'yan sanda ba!",
        memeSub: "Ku huta da hawan jini bana 😂",
        shieldBadge: "BVN · ƘA'IDOJI · TARIHI NA DINDINDIN",
        punchline:
          "Adashen sirri tsakanin amintattu, sahihin BVN, da rasiti na dindindin kan kowane naira.",
        brandCta: "FARA ADASHE LAFIYA →",
      },
      receipts_only: {
        kicker: "RASITI BA SURUTU BA 🧾",
        memeHook:
          "Ku daina sauraron saƙonnin murya 400 a WhatsApp don tabbatar da wanda ya biya Zagaye na 3!",
        memeSub: "Babu gardamar 'Na tura ranar Talata' 😂",
        shieldBadge: "INGANTACCEN RASITI NAN TAKE",
        punchline:
          "Jadawalin masu biya kai tsaye, takardar PDF, da rasiti na dindindin kan kowane kwabo.",
        brandCta: "GYARA ADASHENKU YANZU →",
      },
    },
    landingTagline: "Adashen Zamani · Zubin Kuɗi & Kwasar Adashe",
    landingPitch:
      "Gudanar da amintaccen Adashe ga mutane 2–20 masu BVN. Zaɓen Ƙuri'a ta adalci, biya kai tsaye zuwa walat, da ƙirƙirar fostar talla a cikin app.",
  },

  yo: {
    term: "Àjọ / Ẹ̀sùsù",
    termPlural: "Àwọn Ẹgbẹ́ Àjọ",
    organizerRole: "Olórí Àjọ (Alájọ)",
    privateLabel: "Ìkọ̀kọ̀",
    backToGroups: "Àwọn ẹgbẹ́ mi",
    languageLabel: "Èdè",
    statusForming: (j, l) => `Ń Gba Ènìyàn · ${j} nínú ${l}`,
    statusVotingSchedule: "Ìbò Ìtòlẹ́sẹẹsẹ Ìpele",
    statusRound: (c, t) => `Ìpele ${c} nínú ${t}`,
    statusPaused: "Dúró Díẹ̀",
    statusCompleted: "Ti Parí ✓",
    statusCancelled: "Ti Fagilé",
    potEachRoundZeroFee: "Àpapọ̀ ìkó-owó ní ìpele kọ̀ọ̀kan (0% owó iṣẹ́)",
    potEachRoundWithFee: (feeLabel) => `Ìkó-owó àjọ ní ìpele kọ̀ọ̀kan · ${feeLabel}`,
    eachPersonPays: "Ìdáwó ẹnì kọ̀ọ̀kan",
    peopleWord: "ènìyàn",
    winnerGets: "Ẹni tó kó owó yóò gba",
    netWord: "gangan",
    yourTurnLabel: "Ìpele Rẹ",
    turnOf: (p, t) => `#${p} nínú ${t}`,
    waitingToJoin: (j, l, d) =>
      `A ń dúró de gbogbo ènìyàn: ${j} nínú ${l} ti darapọ̀ · Ìpele 1 bẹ̀rẹ̀ ${d}.`,
    allJoinedVote: (l) =>
      `Gbogbo ènìyàn ${l} ti pé! Dìbò lórí ìtòlẹ́sẹẹsẹ ìkó-owó láti bẹ̀rẹ̀ Ìpele 1.`,
    nextToCollect: "Ẹni tó kàn láti kó owó:",
    dueLabel: "Ọjọ́ ìsanwó",
    paidCountLabel: (p, t) => `${p}/${t} ti san`,
    completedBanner: (net, l) =>
      `Gbogbo ọmọ ẹgbẹ́ ti gba ${net} wọn! Gbogbo ìpele ${l} ti parí.`,
    pausedBanner:
      "A dá àjọ yìí dúró díẹ̀ nípa ìbò ẹgbẹ́. Ṣí Ìbò & Òfin láti tẹ̀síwájú.",
    cancelledBanner: "A ti fagilé àjọ yìí.",
    youPaidRound: (r) => `✓ O ti san Ìpele ${r}`,
    receiptLabel: "Ìwé-ẹ̀rí",
    payRoundButton: (r, amt) => `San Ìpele ${r} · ${amt}`,
    shareInviteLink: "Pín Ìjápọ̀ Ìpè",
    promoFlyerShort: "Ìwé Ìpolówó",
    designPromoFlyer: "Ṣe Ìwé Ìpolówó",
    voteOnTurnOrder: "Dìbò lórí Ìpele",
    fundWallet: (bal) => `Fi Owó Sínú Àpò (${bal})`,
    tabTurns: "Àwọn Ìpele",
    tabVotesRules: "Ìbò & Òfin",
    tabHistory: "Ìtàn",
    everyoneInTitle: "Gbogbo ènìyàn ti pé — a ṣetán!",
    spotsFilledTitle: (f, t) => `Ààyè ${f} nínú ${t} ti kún`,
    everyoneInSubtitle: "Gbogbo ọmọ ẹgbẹ́ ti darapọ̀. Ṣètò ìpele láti bẹ̀rẹ̀ Ìpele 1.",
    inviteMoreSubtitle: (rem) =>
      `Pe ènìyàn ${rem} mìíràn tí o gbẹ́kẹ̀lé láti bẹ̀rẹ̀ Ìpele 1.`,
    copyInviteLink: "Ṣẹ̀dà Ìjápọ̀ Ìpè",
    waitingApprovalHeading: (c) => `Ń dúró de ìfọwọ́sí rẹ (${c})`,
    bvnVerifiedRequested: "A ti jẹ́rìí sí BVN · Ó béèrè láti darapọ̀",
    approve: "Fọwọ́sí",
    decline: "Kọ̀",
    joinedMembersHeading: (c) => `Àwọn ọmọ ẹgbẹ́ tó ti darapọ̀ (${c})`,
    whoHasPaidTitle: "Àwọn tó ti san owó ìpele yìí",
    collectedLabel: "Owó tó wọlé:",
    ofWord: "nínú",
    collectsThisRound: "Ó ń kó owó ní ìpele yìí",
    paidStatus: "Ti san",
    waitingStatus: "Ń dúró",
    payNow: "San báyìí",
    turnOrderTitle: "Ìtòlẹ́sẹẹsẹ Ìkó-owó",
    turnOrderEmpty: (l) =>
      `Ní kété tí gbogbo ààyè bá kún tí àjọ bá bẹ̀rẹ̀, ìpele #1 sí #${l} yóò ti hàn níbí.`,
    turnOrderVotingHint:
      "Ìtòlẹ́sẹẹsẹ ìpele wà fún ìbò — ṣí Ìbò & Òfin láti fọwọ́sí!",
    fairRandomDrawBadge: "Ìfa-kẹ̀kẹ́ Òdodo",
    yourTurnChip: "Ìpele rẹ",
    collectedStatus: "Ti kó owó",
    collectingStatus: (p, t) => `Ń gba owó (${p}/${t})`,
    upcomingStatus: "Tó ń bọ̀",
    refundedStatus: "Ti dá owó padà",
    swapTurnButton: "Pààrọ̀ ìpele",
    circleRulesTitle: "Òfin Ẹgbẹ́ Àjọ",
    circleRulesSubtitle: "Òfin tó ṣe kedere láti dáàbò bo owó gbogbo ènìyàn",
    noOpenVotesTitle: "Kò sí ìbò lọ́wọ́lọ́wọ́",
    noOpenVotesSubtitle:
      "Ìpààrọ̀ ìpele, àfikún àkókò, tàbí ìpinnu ẹgbẹ́ yóò hàn níbí nígbà tí a bá dábàá rẹ̀.",
    openVotesHeading: (c) => `Àwọn ìbò tó ṣí (${c})`,
    pastVotesHeading: (c) => `Àwọn ìbò tó ti kọjá (${c})`,
    potAndPayoutFee: "Ìkó-owó & owó iṣẹ́",
    turnOrderAndDuration: "Ìtòlẹ́sẹẹsẹ & iye àkókò",
    gracePeriodLabel: "Àkókò àforíjì",
    graceHoursDetail: (h) => `Wákàtí ${h} lẹ́yìn ọjọ́ ìsanwó`,
    permanentRecordTitle: "Àkọsílẹ̀ àjọ títí láé",
    permanentRecordSubtitle:
      "Gbogbo ìfa-kẹ̀kẹ́, ìdáwó, ìkó-owó, àti ìpààrọ̀ ìpele wà ní àkọsílẹ̀ tí gbogbo ènìyàn lè rí.",
    exportSchedulePdf: "Gba Àtòjọ PDF",
    completedPayoutsHeading: (c) => `Àwọn ìkó-owó tó ti parí (${c})`,
    currentRoundReceiptsHeading: (c) => `Àwọn ìwé-ẹ̀rí ìpele yìí (${c})`,
    spotsLeftText: (l) => `(Ààyè ${l} kù)`,
    fullText: "(Ti kún)",
    summaryFormula: (m, amt, adv, net, dur) =>
      `Ènìyàn ${m} yóò san ${amt} ${adv} → ẹnì kan yóò kó ${net} ní ìpele kọ̀ọ̀kan fún ${dur}.`,
    potPerRoundLabel: "Àpapọ̀ ìkó-owó",
    scheduleAndGraceLabel: "Àkókò & àforíjì",
    payoutFeeLabel: "Owó iṣẹ́ ìkó-owó",
    freeWalletPayout: "0% (Ọ̀fẹ́ sí àpò owó)",
    createAdasheTitle: "Ṣètò Ẹgbẹ́ Àjọ / Ẹ̀sùsù Rẹ",
    createAdasheSubtitle:
      "Gbogbo ènìyàn san iye kan náà ní ìpele kọ̀ọ̀kan, ẹnì kan sì kó gbogbo rẹ̀.",
    howYourCircleWorks: "Bí àjọ yín ṣe ń ṣiṣẹ́",
    amountPerPersonLabel: "Owó àjọ fún ẹnì kọ̀ọ̀kan",
    numberOfPeopleLabel: "Iye ọmọ ẹgbẹ́",
    howOftenLabel: "Ìgbà mélòó?",
    firstRoundDueLabel: "Ọjọ́ ìpele àkọ́kọ́",
    turnsAndSafetyTitle: "Ìtòlẹ́sẹẹsẹ & Ààbò Àjọ",
    turnsAndSafetySubtitle:
      "Yan bí a ṣe máa pín ìpele kó o sì ṣàyẹ̀wò kí o tó dá a sílẹ̀.",
    whoCollectsFirstLabel: "Ta ló máa kọ́kọ́ kó owó?",
    frequencyLabel: (f) =>
      f === "weekly" ? "Ọ̀sọ̀ọ̀sẹ̀" : f === "biweekly" ? "Ọ̀sẹ̀ Méjì-Méjì" : "Oṣooṣù",
    frequencyAdverb: (f) =>
      f === "weekly" ? "lọ́sọ̀ọ̀sẹ̀" : f === "biweekly" ? "ní gbogbo ọ̀sẹ̀ méjì" : "lóṣooṣù",
    payoutOrderLabel: (m) =>
      m === "random_draw"
        ? "Ìfa-kẹ̀kẹ́ (Òdodo)"
        : m === "join_order"
          ? "Bí Ẹ ṣe Kọ́kọ́ Darapọ̀"
          : "Ìbò Ẹgbẹ́",
    flyerStudioTitle: "Ibùdó Ìṣe Ìwé Ìpolówó Àjọ",
    flyerStudioDesc:
      "Ṣe ìwé ìpolówó tó dára láti fa àwọn ọmọ ẹgbẹ́ tó ṣeé gbẹ́kẹ̀lé sí Àjọ rẹ lórí WhatsApp tàbí Instagram.",
    flyerHeadlines: [
      "ÀÀYÈ KÉKERÉ LÓ KÙ",
      "DARAPỌ̀ MỌ́ ÀJỌ WA",
      "FOWÓ PAMỌ́ · KÓ OWÓ ŃLÁ",
      "ÀJỌ / Ẹ̀SÙSÙ TÓ DÁJÚ",
      "ÀJỌ TUNTUN Ń BẸ̀RẸ̀",
    ],
    flyerEachPersonPays: "OWÓ ÀJỌ (ẸNÌ KỌ̀Ọ̀KAN)",
    flyerCircleSize: "IYE ỌMỌ ẸGBẸ́",
    flyerTurnOrder: "ÌTÒLẸ́SẸẸSẸ",
    flyerFirstRoundDue: "ÌPELE ÀKỌ́KỌ́",
    flyerWinnerCollectsNet: "ÌKÓ-OWÓ ÀJỌ (OWÓ GANGAN SÍ ÀPÒ)",
    flyerWinnerCollectsFree: "ÌKÓ-OWÓ ÀJỌ (0% OWÓ IṢẸ́)",
    flyerTrustHeading: "ÌDÍ TÍ ÀWỌN ÈNÌYÀN FI GBẸ́KẸ̀LÉ ÀJỌ YÌÍ",
    flyerTrustLine1: "✓ A ń jẹ́rìí sí BVN gbogbo ọmọ ẹgbẹ́ kí wọ́n tó darapọ̀",
    flyerTrustLine2: "✓ Ìsanwó lórí àpò owó — ìkó-owó ń lọ tààrà sí àpò ẹni tó kàn",
    flyerTrustLine3: "✓ Ìtòlẹ́sẹẹsẹ tí kò ṣeé yí padà & ìbò ẹgbẹ́",
    flyerJoinNow: "DARAPỌ̀ BÁYÌÍ →",
    flyerSpotsLeftBadge: (left, limit) => `ÀÀYÈ ${left} NÍNÚ ${limit} LÓ KÙ`,
    flyerHostedBy: (name) => `Olórí Àjọ: ${name}  ·  Ẹgbẹ́ Ìkọ̀kọ̀ Tó Jẹ́rìí sí BVN`,
    flyerSoon: "Láìpẹ́",
    flyerHeroSubWithFee: (gross, feePct) =>
      `Àpapọ̀ ${gross} · ${feePct}% owó iṣẹ́ · Ìsanwó lẹ́sẹ̀kẹsẹ̀ sí àpò`,
    flyerHeroSubFree: (members, amt) =>
      `Ènìyàn ${members} × ${amt} · Ìsanwó lẹ́sẹ̀kẹsẹ̀ sí àpò`,
    flyerGraceShort: (h) => `Àforíjì wákàtí ${h}`,
    flyerJoinLinkLabel: "ÌJÁPỌ̀ ÌDARAPỌ̀",
    flyerFooterTagline: "Fowó pamọ́ pọ̀. Pinnu pọ̀.",
    flyerBrandTitle: "Àjọ CollectiPay",
    flyerBrandHeadline: "ÀJỌ / Ẹ̀SÙSÙ ÌGBÀLÓDÉ TÓ DÁJÚ",
    flyerBrandCtaSub: "Àjọ àkọ́kọ́ lọ́fẹ̀ẹ́ · Ènìyàn 2–20 tó ní BVN",
    flyerSpotsProgress: (filled, total) => `Ààyè ${filled}/${total} ti kún`,
    flyerViralPacks: {
      december_japa: {
        kicker: "ÌKÌLỌ̀ OṢÙ KEJÌLÁ 🚨",
        memeHook:
          "Ní ibì kan ní Nàìjíríà báyìí, ẹnì kan ń gbèrò láti sálọ pẹ̀lú owó àjọ àwọn ènìyàn ní Oṣù Kejìlá yìí.",
        memeSub: "Rántí Ọlọ́run o 😂",
        shieldBadge: "KÌ Í ṢE NÍ ÀJỌ YÌÍ · BVN WÀ",
        punchline:
          "Gbogbo ọmọ ẹgbẹ́ ní BVN tó dánilójú. Owó àjọ ń wọ àpò ẹni tó kàn lẹ́sẹ̀kẹsẹ̀ láìsí àwáwí.",
        brandCta: "BẸ̀RẸ̀ ÀJỌ TÓ DÁJÚ →",
      },
      remember_god: {
        kicker: "ÀDÚRÀ + ÀÀBÒ 🛡️",
        memeHook:
          "Ṣé o ṣì ń bẹ Alájọ rẹ pé kó 'rántí Ọlọ́run' kí ọjọ́ ìkó-owó tó dé?",
        memeSub: "Àdúrà dára o — àmọ́ BVN àti ìsanwó aládàáṣe tún dájú jù! 😂",
        shieldBadge: "BVN · ÌPELE TÓ DÚRÓ · ÌSANWÓ KÍÁ",
        punchline:
          "Kò sí ẹnì kankan tó ń kó owó pamọ́ sọ́wọ́. Ìtòlẹ́sẹẹsẹ wà ní ìdánilójú, owó sì ń wọ àpò lẹ́sẹ̀kẹsẹ̀.",
        brandCta: "DÁÀBÒ BO ÀJỌ RẸ →",
      },
      no_stories: {
        kicker: "KÒ SÍ ÀWÁWÍ MỌ́ 📵",
        memeHook:
          "Ṣé ó ti sú ẹ láti máa gbọ́ 'Fóònù mi bọ́ sínú omi' tàbí 'Nẹ́tíwọ́ọ̀kì báńkì kò dára' lọ́jọ́ ìkó-owó?",
        memeSub: "Ìtàn asán ti dópin 😂",
        shieldBadge: "ÌSANWÓ ALÁDÀÁṢE SÍ ÀPÒ OWÓ",
        punchline:
          "Ní kété tí gbogbo ènìyàn bá sanwó, CollectiPay yóò fi owó àjọ sínú àpò ẹni tó kàn fúnra rẹ̀.",
        brandCta: "FÒPIN SÍ ÀWÁWÍ →",
        excuses: ["Fóònù mi bọ́ sínú omi 📵", "Nẹ́tíwọ́ọ̀kì báńkì kò dára 📶"],
      },
      no_police: {
        kicker: "ÌFỌ̀KÀNBALẸ̀ NÌKAN 🕊️",
        memeHook:
          "Ná owó àjọ Oṣù Kejìlá rẹ ní àlàáfíà — kì í ṣe láti máa lé Alájọ lọ sí àgọ́ ọlọ́pàá!",
        memeSub: "Dáàbò bo àlàáfíà rẹ lọ́dún yìí 😂",
        shieldBadge: "BVN · ÒFIN ẸGBẸ́ · ÀKỌSÍLẸ̀",
        punchline:
          "Ẹgbẹ́ ìkọ̀kọ̀ fún àwọn tó ṣeé gbẹ́kẹ̀lé, ìjẹ́rìí BVN, àti àkọsílẹ̀ títí láé fún gbogbo naira.",
        brandCta: "FOWÓ PAMỌ́ NÍ ÀLÀÁFÍÀ →",
      },
      receipts_only: {
        kicker: "ÌWÉ-Ẹ̀RÍ, KÌ Í ṢE ARIWO 🧾",
        memeHook:
          "Dáwọ́ títẹ́tí sí ìfọ̀rọ̀ránṣẹ́ ohùn 400 lórí WhatsApp dúró láti mọ ẹni tó san Ìpele 3!",
        memeSub: "Kò sí àríyànjiyàn 'Mo ránṣẹ́ lọ́jọ́ Ìṣẹ́gun' mọ́ 😂",
        shieldBadge: "ÌWÉ-Ẹ̀RÍ LẸ́SẸ̀KẸSẸ̀",
        punchline:
          "Àtòjọ àwọn tó ti sanwó lójú ẹsẹ̀, ìwé PDF, àti ìwé-ẹ̀rí títí láé fún gbogbo kọ́bọ̀.",
        brandCta: "MÚ ÀJỌ RẸ DÁRA SÍ I →",
      },
    },
    landingTagline: "Àjọ / Ẹ̀sùsù Ìgbàlódé · Ààbò & Òdodo",
    landingPitch:
      "Ṣe Àjọ àti Ẹ̀sùsù pẹ̀lú ènìyàn 2–20 tó ní BVN. Ìfa-kẹ̀kẹ́ òdodo, ìsanwó aládàáṣe lẹ́sẹ̀kẹsẹ̀ sí àpò owó, ìbò ẹgbẹ́, àti ìwé ìpolówó láti fa àwọn ọmọ ẹgbẹ́.",
  },

  ig: {
    term: "Ịsụsụ / Esusu",
    termPlural: "Otu Ịsụsụ",
    organizerRole: "Onye Isi Ịsụsụ",
    privateLabel: "Nke Nzuzo",
    backToGroups: "Otu m",
    languageLabel: "Asụsụ",
    statusForming: (j, l) => `Na-anakọta Ndị Otu · ${j} n'ime ${l}`,
    statusVotingSchedule: "Ntụli Aka Usoro Agba",
    statusRound: (c, t) => `Agba ${c} n'ime ${t}`,
    statusPaused: "E kwụsịtụrụ",
    statusCompleted: "Emechara ✓",
    statusCancelled: "A kagburu",
    potEachRoundZeroFee: "Ngụkọta ego agba ọ bụla (0% ụgwọ)",
    potEachRoundWithFee: (feeLabel) => `Ngụkọta ego agba ọ bụla · ${feeLabel}`,
    eachPersonPays: "Ụtụ onye ọ bụla",
    peopleWord: "mmadụ",
    winnerGets: "Onye na-eburu ego ga-enweta",
    netWord: "n'akpa",
    yourTurnLabel: "Agba Gị",
    turnOf: (p, t) => `#${p} n'ime ${t}`,
    waitingToJoin: (j, l, d) =>
      `Na-eche ka mmadụ niile bata: ${j} n'ime ${l} abatala · Agba 1 ga-amalite ${d}.`,
    allJoinedVote: (l) =>
      `Mmadụ ${l} niile ezuela! Tụọ ntụli aka n'usoro agba ka Agba 1 malite.`,
    nextToCollect: "Onye ga-eburu ego n'agba a:",
    dueLabel: "Ụbọchị ịkwụ ụgwọ",
    paidCountLabel: (p, t) => `${p}/${t} akwụọla`,
    completedBanner: (net, l) =>
      `Onye otu ọ bụla enwetala ${net} ya! Agba ${l} niile emechala.`,
    pausedBanner:
      "E kwụsịtụrụ ịsụsụ a site na ntụli aka. Meghee Ntụli Aka & Iwu ka unu maliteghachi.",
    cancelledBanner: "A kagbuola ịsụsụ a.",
    youPaidRound: (r) => `✓ Ị kwụọla Ụtụ Agba ${r}`,
    receiptLabel: "Risiti",
    payRoundButton: (r, amt) => `Kwụọ Agba ${r} · ${amt}`,
    shareInviteLink: "Kesaa Njikọ Ọkpụkpọ",
    promoFlyerShort: "Mgbasa Ozi",
    designPromoFlyer: "Mepụta Mgbasa Ozi",
    voteOnTurnOrder: "Tụọ Ntụli Aka Usoro",
    fundWallet: (bal) => `Tinye Ego n'Akpa (${bal})`,
    tabTurns: "Usoro Agba",
    tabVotesRules: "Ntụli Aka & Iwu",
    tabHistory: "Akụkọ",
    everyoneInTitle: "Mmadụ niile ezuela — anyị adịla njikere ịmalite!",
    spotsFilledTitle: (f, t) => `Ohere ${f} n'ime ${t} ejula`,
    everyoneInSubtitle: "Ndị otu niile abatala. Hazie usoro agba ka Agba 1 meghee.",
    inviteMoreSubtitle: (rem) =>
      rem === 1
        ? "Kpọọ mmadụ 1 ọzọ ị tụkwasịrị obi ka Agba 1 malite."
        : `Kpọọ mmadụ ${rem} ọzọ ndị ị tụkwasịrị obi ka Agba 1 malite.`,
    copyInviteLink: "Detuo Njikọ Ọkpụkpọ",
    waitingApprovalHeading: (c) => `Na-eche nkwenye gị (${c})`,
    bvnVerifiedRequested: "E nyochala BVN · Ọ rịọrọ ịbata",
    approve: "Kwenye",
    decline: "Jụ",
    joinedMembersHeading: (c) => `Ndị otu batara (${c})`,
    whoHasPaidTitle: "Ndị kwụọla ụtụ n'agba a",
    collectedLabel: "A natara:",
    ofWord: "n'ime",
    collectsThisRound: "Ga-eburu ego n'agba a",
    paidStatus: "Akwụọla",
    waitingStatus: "Na-eche",
    payNow: "Kwụọ ugbu a",
    turnOrderTitle: "Usoro Agba Nnweta Ego",
    turnOrderEmpty: (l) =>
      `Ozugbo ohere niile juru ma malite otu a, a ga-akpọchi usoro agba #1 ruo #${l} ebe a.`,
    turnOrderVotingHint:
      "Usoro agba dị maka ntụli aka — lelee Ntụli Aka & Iwu ka ị kwado ya!",
    fairRandomDrawBadge: "Ịtụ Nza Eziokwu",
    yourTurnChip: "Agba gị",
    collectedStatus: "O burula ego",
    collectingStatus: (p, t) => `Na-anakọta (${p}/${t})`,
    upcomingStatus: "Na-abịa",
    refundedStatus: "E weghachiri ego",
    swapTurnButton: "Gbanwee agba",
    circleRulesTitle: "Iwu Otu Ịsụsụ",
    circleRulesSubtitle: "Iwu doro anya na-echebe ego mmadụ niile",
    noOpenVotesTitle: "Enweghị ntụli aka mepere ugbu a",
    noOpenVotesSubtitle:
      "Mgbanwe agba, mgbakwunye oge, na mkpebi otu ga-apụta ebe a mgbe e tinyere ya.",
    openVotesHeading: (c) => `Ntụli aka mepere (${c})`,
    pastVotesHeading: (c) => `Ntụli aka gara aga (${c})`,
    potAndPayoutFee: "Nnweta ego & ụgwọ",
    turnOrderAndDuration: "Usoro agba & oge",
    gracePeriodLabel: "Oge mgbakwunye",
    graceHoursDetail: (h) => `Awa ${h} mgbe ụbọchị ịkwụ ụgwọ gasịrị`,
    permanentRecordTitle: "Ndekọ ịsụsụ na-adịgide adịgide",
    permanentRecordSubtitle:
      "Ịtụ nza, ịkwụ ụtụ, nnweta ego, na mgbanwe agba ọ bụla dị maka onye otu ọ bụla ịhụ.",
    exportSchedulePdf: "Budata Usoro PDF",
    completedPayoutsHeading: (c) => `Nnweta ego emechara (${c})`,
    currentRoundReceiptsHeading: (c) => `Risiti agba a (${c})`,
    spotsLeftText: (l) => `(Ohere ${l} fọdụrụ)`,
    fullText: "(Ejula)",
    summaryFormula: (m, amt, adv, net, dur) =>
      `Mmadụ ${m} na-akwụ ${amt} ${adv} → otu onye na-enweta ${net} n'agba ọ bụla ruo ${dur}.`,
    potPerRoundLabel: "Ego agba ọ bụla",
    scheduleAndGraceLabel: "Oge & mgbakwunye",
    payoutFeeLabel: "Ụgwọ nnweta",
    freeWalletPayout: "0% (N'efu n'akpa ego)",
    createAdasheTitle: "Hazie Otu Ịsụsụ / Esusu Gị",
    createAdasheSubtitle:
      "Onye ọ bụla na-akwụ otu ego n'agba ọ bụla, otu onye eburu ngụkọta ego ahụ.",
    howYourCircleWorks: "Ka ịsụsụ gị si arụ ọrụ",
    amountPerPersonLabel: "Ụtụ onye ọ bụla",
    numberOfPeopleLabel: "Ọnụọgụgụ ndị otu",
    howOftenLabel: "Ugboro ole?",
    firstRoundDueLabel: "Ụbọchị agba mbụ",
    turnsAndSafetyTitle: "Usoro agba & nchekwa",
    turnsAndSafetySubtitle:
      "Họrọ ka e si ekpebi usoro agba ma lelee tupu ị mepụta ya.",
    whoCollectsFirstLabel: "Onye ga-ebu ụzọ buru ego?",
    frequencyLabel: (f) =>
      f === "weekly" ? "Kwa Izu" : f === "biweekly" ? "Izu Abụọ Ọ Bụla" : "Kwa Ọnwa",
    frequencyAdverb: (f) =>
      f === "weekly" ? "kwa izu" : f === "biweekly" ? "izu abụọ ọ bụla" : "kwa ọnwa",
    payoutOrderLabel: (m) =>
      m === "random_draw"
        ? "Ịtụ Nza (Eziokwu)"
        : m === "join_order"
          ? "Usoro Mbata"
          : "Ntụli Aka Otu",
    flyerStudioTitle: "Mepụta Mgbasa Ozi Ịsụsụ",
    flyerStudioDesc:
      "Mepụta akwụkwọ mgbasa ozi mara mma iji kpọta ndị otu kwesịrị ntụkwasị obi na WhatsApp ma ọ bụ Instagram.",
    flyerHeadlines: [
      "OHERE OLE NA OLE FỌDỤRỤ",
      "BATA N'ỊSỤSỤ ANYỊ",
      "CHEKWAA EGO · BURU NNUKWU EGO",
      "ỊSỤSỤ / ESUSU KWESỊRỊ NTỤKWASỊ OBI",
      "ỊSỤSỤ ỌHỤRỤ NA-AMALITE",
    ],
    flyerEachPersonPays: "ỤTỤ ONYE Ọ BỤLA",
    flyerCircleSize: "NDỊ OTU",
    flyerTurnOrder: "USORO AGBA",
    flyerFirstRoundDue: "AGBA MBỤ",
    flyerWinnerCollectsNet: "NNWETA EGO (EGO ZURU OKE N'AKPA)",
    flyerWinnerCollectsFree: "NNWETA EGO (0% ỤGWỌ)",
    flyerTrustHeading: "IHE MERE NDỊ OTU JI TỤKWASỊ ỊSỤSỤ A OBI",
    flyerTrustLine1: "✓ Onye ọ bụla na-enyocha BVN ya tupu ọ bata",
    flyerTrustLine2: "✓ Ịkwụ ụgwọ n'akpa ego — a na-eziga ego ozugbo mmadụ niile kwụchara ụgwọ",
    flyerTrustLine3: "✓ Usoro agba a kpọchiri & ntụli aka ndị otu",
    flyerJoinNow: "BATA UGBU A →",
    flyerSpotsLeftBadge: (left, limit) => `OHERE ${left} N'IME ${limit} FỌDỤRỤ`,
    flyerHostedBy: (name) => `Onye Isi Ịsụsụ: ${name}  ·  E Nyochala BVN`,
    flyerSoon: "N'oge na-adịghị anya",
    flyerHeroSubWithFee: (gross, feePct) =>
      `Ngụkọta ${gross} · ${feePct}% ụgwọ · A na-eziga n'akpa ozugbo`,
    flyerHeroSubFree: (members, amt) =>
      `Mmadụ ${members} × ${amt} · A na-eziga n'akpa ozugbo`,
    flyerGraceShort: (h) => `Mgbakwunye awa ${h}`,
    flyerJoinLinkLabel: "NJIKỌ MBATA",
    flyerFooterTagline: "Chekwaa ego ọnụ. Kpebie ọnụ.",
    flyerBrandTitle: "Ịsụsụ CollectiPay",
    flyerBrandHeadline: "ỊSỤSỤ ỌGBARA ỌHỤRỤ DỊ NCHEBE",
    flyerBrandCtaSub: "Ịsụsụ mbụ n'efu · Mmadụ 2–20 nwere BVN",
    flyerSpotsProgress: (filled, total) => `Ohere ${filled}/${total} ejula`,
    flyerViralPacks: {
      december_japa: {
        kicker: "ỊDỌ AKA NÁ NTỊ DISEMBA 🚨",
        memeHook:
          "N'otu ebe na Naịjirịa ugbu a, mmadụ na-akwado iwere ego ịsụsụ ndị mmadụ gbaa ọsọ na Disemba a.",
        memeSub: "Cheta Chukwu o 😂",
        shieldBadge: "Ọ BỤGHỊ N'ỊSỤSỤ A · BVN DỊ",
        punchline:
          "E nyochala BVN onye ọ bụla. Ozugbo mmadụ niile kwụchara, ego na-abanye n'akpa onye agba ozugbo.",
        brandCta: "MALITE ỊSỤSỤ N'UDO →",
      },
      remember_god: {
        kicker: "EKPERE + NCHEKWA 🛡️",
        memeHook:
          "Ị ka na-arịọ onye isi ịsụsụ gị ka o 'cheta Chukwu' tupu ụbọchị nnweta ego eruo?",
        memeSub:
          "Ekpere dị mma o — mana BVN na iziga ego ozugbo ka nwee ntụkwasị obi! 😂",
        shieldBadge: "BVN · USORO A KPỌCHIRI · OZUGBO",
        punchline:
          "Ọ dịghị onye na-ejide ego n'aka. Usoro agba kpọchiri akpọchi, ego na-eru akpa gị ozugbo.",
        brandCta: "CHEKWAA ỊSỤSỤ GỊ →",
      },
      no_stories: {
        kicker: "AKỤKỌ AGWỤLA 📵",
        memeHook:
          "Ike ọ gwụla gị ịnụ 'Ekwentị m dara n'ime mmiri' ma ọ bụ 'Netwọk dị njọ' n'ụbọchị nnweta ego?",
        memeSub: "Ịghọgbu mmadụ agwụla 😂",
        shieldBadge: "IZIGA EGO OZUGBO N'AKPA",
        punchline:
          "Ozugbo mmadụ niile kwụchara ụtụ, CollectiPay na-eziga ego agba ahụ n'akpa onye na-eburu ya ozugbo.",
        brandCta: "KWỤSỊ AKỤKỌ UGBU A →",
        excuses: ["Ekwentị m dara n'ime mmiri 📵", "Netwọk dị njọ 📶"],
      },
      no_police: {
        kicker: "UDO OBI NANI 🕊️",
        memeHook:
          "Rie ego ịsụsụ Disemba gị n'udo — ọ bụghị ịchụ onye isi ịsụsụ gaa n'ụlọ ọrụ ndị uwe ojii!",
        memeSub: "Chekwaa obi gị n'afọ a 😂",
        shieldBadge: "BVN · IWU OTU · NDEKỌ ZURU OKE",
        punchline:
          "Otu nzuzo maka ndị ị tụkwasịrị obi, nyocha BVN, na ndekọ na-adịgide adịgide maka kọbọ ọ bụla.",
        brandCta: "CHEKWAA EGO N'UDO →",
      },
      receipts_only: {
        kicker: "RISITI, Ọ BỤGHỊ ỌGBA AGHARA 🧾",
        memeHook:
          "Kwụsị ige ozi olu 400 na WhatsApp ka ị mara onye kwụrụ ụtụ Agba 3!",
        memeSub: "Arụmụka 'E zigara m ya n'izu gara aga' agwụla 😂",
        shieldBadge: "RISITI OZUGBO N'EGO Ọ BỤLA",
        punchline:
          "Ndepụta ndị kwụrụ ụgwọ ozugbo, usoro PDF, na risiti na-adịgide adịgide maka kọbọ ọ bụla.",
        brandCta: "MEZIE ỊSỤSỤ GỊ UGBU A →",
      },
    },
    landingTagline: "Ịsụsụ / Esusu Ọgbara Ọhụrụ · Ìgwè Bụ Ike",
    landingPitch:
      "Hazie Ịsụsụ na Esusu n'udo maka mmadụ 2–20 nwere BVN. Ịtụ nza eziokwu, nnweta ego ozugbo n'akpa ego, ntụli aka ndị otu, na mgbasa ozi dị mma.",
  },

  pcm: {
    term: "Ajo / Adashe",
    termPlural: "Ajo / Adashe Circles",
    organizerRole: "Circle Boss",
    privateLabel: "Private",
    backToGroups: "My groups",
    languageLabel: "Language",
    statusForming: (j, l) => `Dey Gather · ${j} of ${l} don enter`,
    statusVotingSchedule: "Dey Vote Who Go Collect First",
    statusRound: (c, t) => `Round ${c} of ${t}`,
    statusPaused: "Hold Small",
    statusCompleted: "All Done ✓",
    statusCancelled: "Cancelled",
    potEachRoundZeroFee: "Full pot every round (0% charge)",
    potEachRoundWithFee: (feeLabel) => `Full pot every round · ${feeLabel}`,
    eachPersonPays: "Everybody drop",
    peopleWord: "people",
    winnerGets: "Recipient go collect",
    netWord: "clean",
    yourTurnLabel: "Your Turn",
    turnOf: (p, t) => `#${p} of ${t}`,
    waitingToJoin: (j, l, d) =>
      `We dey wait make everybody enter: ${j} of ${l} don join · Round 1 date na ${d}.`,
    allJoinedVote: (l) =>
      `All ${l} people don complete! Vote who go collect first make Round 1 start sharp-sharp.`,
    nextToCollect: "Person wey turn reach this round:",
    dueLabel: "Due",
    paidCountLabel: (p, t) => `${p}/${t} don pay`,
    completedBanner: (net, l) =>
      `Everybody don collect their ${net}! All ${l} rounds don finish clean.`,
    pausedBanner:
      "Members don vote to hold this circle small. Open Votes & Rules to continue anytime.",
    cancelledBanner: "Dem don cancel this circle.",
    youPaidRound: (r) => `✓ You don drop Round ${r}`,
    receiptLabel: "Receipt",
    payRoundButton: (r, amt) => `Drop Round ${r} · ${amt}`,
    shareInviteLink: "Send Invite Link",
    promoFlyerShort: "Ad Flyer",
    designPromoFlyer: "Design Ad Flyer",
    voteOnTurnOrder: "Vote Turn Order",
    fundWallet: (bal) => `Top Up Wallet (${bal})`,
    tabTurns: "Who Turn?",
    tabVotesRules: "Votes & Rules",
    tabHistory: "Record",
    everyoneInTitle: "Everybody don complete — make we start!",
    spotsFilledTitle: (f, t) => `${f} of ${t} slots don full`,
    everyoneInSubtitle: "Everybody don enter. Set who go collect first make Round 1 start.",
    inviteMoreSubtitle: (rem) =>
      `Invite ${rem} more trusted ${rem === 1 ? "person" : "people"} make Round 1 start.`,
    copyInviteLink: "Copy Invite Link",
    waitingApprovalHeading: (c) => `People wey dey wait your approval (${c})`,
    bvnVerifiedRequested: "BVN confirmed · Wan join circle",
    approve: "Accept",
    decline: "Reject",
    joinedMembersHeading: (c) => `People wey don join (${c})`,
    whoHasPaidTitle: "Who don drop money this round?",
    collectedLabel: "Total entered:",
    ofWord: "of",
    collectsThisRound: "Dey collect this round",
    paidStatus: "Don pay",
    waitingStatus: "Dey wait",
    payNow: "Pay now",
    turnOrderTitle: "Turn Order (Who Go Collect When)",
    turnOrderEmpty: (l) =>
      `Once all slots full and circle start, everybody turn #1 to #${l} go lock here.`,
    turnOrderVotingHint:
      "Turn order dey for vote — open Votes & Rules to approve am!",
    fairRandomDrawBadge: "Fair Ballot Draw",
    yourTurnChip: "Your turn",
    collectedStatus: "Don collect",
    collectingStatus: (p, t) => `Dey collect (${p}/${t})`,
    upcomingStatus: "Next",
    refundedStatus: "Money don return",
    swapTurnButton: "Switch turn",
    circleRulesTitle: "Circle Rules",
    circleRulesSubtitle: "Clear rules wey dey protect everybody money",
    noOpenVotesTitle: "No open vote right now",
    noOpenVotesSubtitle:
      "Turn swap, extra time, and group decisions go show here anytime somebody bring am up.",
    openVotesHeading: (c) => `Open votes (${c})`,
    pastVotesHeading: (c) => `Past votes (${c})`,
    potAndPayoutFee: "Pot & payout fee",
    turnOrderAndDuration: "Turn order & how long",
    gracePeriodLabel: "Extra grace time",
    graceHoursDetail: (h) => `${h} hours after due date`,
    permanentRecordTitle: "Permanent circle record",
    permanentRecordSubtitle:
      "Every ballot draw, payment, payout, and turn switch dey locked permanently for everybody to see.",
    exportSchedulePdf: "Download Schedule PDF",
    completedPayoutsHeading: (c) => `Pots wey don pay out (${c})`,
    currentRoundReceiptsHeading: (c) => `This round receipts (${c})`,
    spotsLeftText: (l) => (l === 1 ? "(1 slot remain)" : `(${l} slots remain)`),
    fullText: "(Full)",
    summaryFormula: (m, amt, adv, net, dur) =>
      `${m} people go drop ${amt} ${adv} → 1 person go collect ${net} every round for ${dur}.`,
    potPerRoundLabel: "Pot per round",
    scheduleAndGraceLabel: "Schedule & grace",
    payoutFeeLabel: "Payout fee",
    freeWalletPayout: "0% (Free wallet payout)",
    createAdasheTitle: "Set Up Your Ajo / Adashe Circle",
    createAdasheSubtitle:
      "Everybody drop the same money every round, one person collect the whole pot.",
    howYourCircleWorks: "How your circle go work",
    amountPerPersonLabel: "How much each person go drop",
    numberOfPeopleLabel: "How many people",
    howOftenLabel: "How often?",
    firstRoundDueLabel: "First round due date",
    turnsAndSafetyTitle: "Turns & circle safety",
    turnsAndSafetySubtitle:
      "Pick how una go share turns and check everything before you create am.",
    whoCollectsFirstLabel: "Who go collect first?",
    frequencyLabel: (f) =>
      f === "weekly" ? "Every Week" : f === "biweekly" ? "Every 2 Weeks" : "Every Month",
    frequencyAdverb: (f) =>
      f === "weekly" ? "every week" : f === "biweekly" ? "every 2 weeks" : "every month",
    payoutOrderLabel: (m) =>
      m === "random_draw"
        ? "Fair Ballot Draw"
        : m === "join_order"
          ? "First-Come First-Collect"
          : "Everybody Vote Order",
    flyerStudioTitle: "Ajo / Adashe Promo Flyer Studio",
    flyerStudioDesc:
      "Design fine flyer post for WhatsApp Status, Instagram, or print make trusted people enter sharp-sharp.",
    flyerHeadlines: [
      "NA SMALL SLOT REMAIN!",
      "JOIN OUR AJO / ADASHE",
      "SAVE SMALL · COLLECT BIG POT",
      "TRUSTED CONTRIBUTION CIRCLE",
      "NEW AJO CIRCLE DEY START",
    ],
    flyerEachPersonPays: "EVERYBODY DROP",
    flyerCircleSize: "HOW MANY PEOPLE",
    flyerTurnOrder: "WHO COLLECT FIRST",
    flyerFirstRoundDue: "ROUND 1 DATE",
    flyerWinnerCollectsNet: "EACH MEMBER GO COLLECT (CLEAN)",
    flyerWinnerCollectsFree: "EACH MEMBER GO COLLECT (0% FEE)",
    flyerTrustHeading: "WHY PEOPLE TRUST THIS CIRCLE",
    flyerTrustLine1: "✓ Everybody must verify their 11-digit BVN before dem fit enter",
    flyerTrustLine2: "✓ Pay from wallet — money go land di recipient wallet sharp-sharp once everybody drop",
    flyerTrustLine3: "✓ Turn order locked & everybody get voice with group vote",
    flyerJoinNow: "JOIN NOW →",
    flyerSpotsLeftBadge: (left, limit) =>
      left === 1 ? `NA ONLY 1 OF ${limit} SLOT REMAIN` : `${left} OF ${limit} SLOTS REMAIN`,
    flyerHostedBy: (name) => `Circle Boss: ${name}  ·  BVN-Verified Circle`,
    flyerSoon: "Soon",
    flyerHeroSubWithFee: (gross, feePct) =>
      `Full pot ${gross} · ${feePct}% fee · Auto-credit to wallet`,
    flyerHeroSubFree: (members, amt) =>
      `${members} people × ${amt} · Sharp wallet payout`,
    flyerGraceShort: (h) => `${h}h extra time`,
    flyerJoinLinkLabel: "JOIN LINK",
    flyerFooterTagline: "Save together. Decide together.",
    flyerBrandTitle: "CollectiPay Ajo / Adashe",
    flyerBrandHeadline: "CLEAN AJO · ZERO STORIES",
    flyerBrandCtaSub: "1st circle free · 2–20 BVN-verified people",
    flyerSpotsProgress: (filled, total) => `${filled}/${total} slots don full`,
    flyerViralPacks: {
      december_japa: {
        kicker: "DECEMBER GIST 🚨",
        memeHook:
          "Somewhere for Nigeria right now, somebody dey plan to carry people contribution money japa this December.",
        memeSub: "Remember God o 😂",
        shieldBadge: "NO BE FOR THIS CIRCLE · BVN LOCKED",
        punchline:
          "Everybody BVN dey verified. Once last person drop, full pot go land di recipient wallet sharp-sharp!",
        brandCta: "START CLEAN AJO FREE →",
      },
      remember_god: {
        kicker: "PRAYER + DOUBLE LOCK 🛡️",
        memeHook:
          "You still dey beg your Alajo make e 'Remember God' before your turn reach?",
        memeSub:
          "Prayer good o — but BVN + Auto-Payout dey give full peace of mind! 😂",
        shieldBadge: "BVN · LOCKED TURNS · SHARP PAYOUT",
        punchline:
          "Nobody dey hold your cash for hand. Turns don lock, group dey vote, wallet go alert you sharp!",
        brandCta: "SECURE YOUR AJO FREE →",
      },
      no_stories: {
        kicker: "NO MORE STORIES 📵",
        memeHook:
          "You don tire to hear 'My phone enter water' or 'Bank network dey do somehow' on payout day?",
        memeSub: "Collector wey dey off phone don cast 😂",
        shieldBadge: "AUTO-CREDIT TO WALLET",
        punchline:
          "Once everybody drop their own, CollectiPay go credit di recipient wallet automatically — zero story!",
        brandCta: "STOP STORIES TODAY →",
        excuses: ["My phone enter water 📵", "Bank network dey do somehow 📶"],
      },
      no_police: {
        kicker: "ZERO WAHALA DECEMBER 🕊️",
        memeHook:
          "Chop your December pot with peace of mind — no be to dey drag collector go police station!",
        memeSub: "Protect your BP this year abeg 😂",
        shieldBadge: "BVN · CLEAR RULES · FULL RECORD",
        punchline:
          "Private circle for people you trust, verified BVN, and permanent record for every single naira.",
        brandCta: "SAVE WITH PEACE →",
      },
      receipts_only: {
        kicker: "RECEIPT ONLY, NO DRAMA 🧾",
        memeHook:
          "Stop scrolling 400 WhatsApp voice notes just to check who don pay Round 3!",
        memeSub: "No more 'I send am since Tuesday' argument 😂",
        shieldBadge: "INSTANT RECEIPT EVERY KOBO",
        punchline:
          "Live tracker of who don pay, downloadable PDF schedule, and permanent receipt for every kobo.",
        brandCta: "UPGRADE YOUR AJO NOW →",
      },
    },
    landingTagline: "Clean Ajo & Adashe · Zero Stories",
    landingPitch:
      "Do clean Ajo / Adashe with 2–20 BVN-verified people. Fair ballot draw, sharp-sharp wallet payout once everybody drop, group voting, and fine promo flyers wey ready to post.",
  },
};

const GLOBAL_LANG_KEY = "collectipay:adashe:lang";
const LANG_CHANGE_EVENT = "collectipay:adashe-lang-change";

export function isValidAdasheLang(value: unknown): value is AdasheLanguageCode {
  return value === "en" || value === "ha" || value === "yo" || value === "ig" || value === "pcm";
}

export function getAdasheStrings(lang: AdasheLanguageCode): AdasheStrings {
  return DICTIONARY[lang] || DICTIONARY.en;
}

export function getAdasheLanguageMeta(lang: AdasheLanguageCode): AdasheLanguageMeta {
  return ADASHE_LANGUAGES.find((l) => l.code === lang) || ADASHE_LANGUAGES[0];
}

export function readStoredAdasheLanguage(groupId?: string | null): AdasheLanguageCode {
  try {
    if (groupId) {
      const perGroup = localStorage.getItem(`${GLOBAL_LANG_KEY}:${groupId}`);
      if (isValidAdasheLang(perGroup)) return perGroup;
    }
    const global = localStorage.getItem(GLOBAL_LANG_KEY);
    if (isValidAdasheLang(global)) return global;
  } catch {
    // Storage unavailable in restricted browser mode
  }
  return "en";
}

export function saveAdasheLanguage(lang: AdasheLanguageCode, groupId?: string | null) {
  try {
    localStorage.setItem(GLOBAL_LANG_KEY, lang);
    if (groupId) {
      localStorage.setItem(`${GLOBAL_LANG_KEY}:${groupId}`, lang);
    }
  } catch {
    // Ignore storage errors so in-page language sync still works
  }

  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(
        new CustomEvent(LANG_CHANGE_EVENT, { detail: { lang, groupId: groupId ?? null } })
      );
    } catch {
      // Ignore event dispatch errors in restricted environments
    }
  }
}

export function useAdasheLanguage(groupId?: string | null) {
  const [lang, setLangState] = useState<AdasheLanguageCode>(() =>
    readStoredAdasheLanguage(groupId)
  );

  useEffect(() => {
    setLangState(readStoredAdasheLanguage(groupId));
  }, [groupId]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ lang?: AdasheLanguageCode; groupId?: string | null }>)
        .detail;
      if (!detail?.lang || !isValidAdasheLang(detail.lang)) return;
      if (!detail.groupId || !groupId || detail.groupId === groupId) {
        setLangState(detail.lang);
      }
    };

    const storageHandler = (event: StorageEvent) => {
      const perGroupKey = groupId ? `${GLOBAL_LANG_KEY}:${groupId}` : null;
      if (event.key === null) {
        setLangState(readStoredAdasheLanguage(groupId));
        return;
      }
      if (perGroupKey && event.key === perGroupKey) {
        setLangState(
          isValidAdasheLang(event.newValue) ? event.newValue : readStoredAdasheLanguage(groupId)
        );
        return;
      }
      if (event.key === GLOBAL_LANG_KEY) {
        if (perGroupKey) {
          setLangState(readStoredAdasheLanguage(groupId));
        } else {
          setLangState(isValidAdasheLang(event.newValue) ? event.newValue : "en");
        }
      }
    };

    window.addEventListener(LANG_CHANGE_EVENT, handler);
    window.addEventListener("storage", storageHandler);
    return () => {
      window.removeEventListener(LANG_CHANGE_EVENT, handler);
      window.removeEventListener("storage", storageHandler);
    };
  }, [groupId]);

  const setLang = useCallback(
    (next: AdasheLanguageCode) => {
      setLangState(next);
      saveAdasheLanguage(next, groupId);
    },
    [groupId]
  );

  return {
    lang,
    setLang,
    t: getAdasheStrings(lang),
    meta: getAdasheLanguageMeta(lang),
  };
}
