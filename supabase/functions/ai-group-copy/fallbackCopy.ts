export type TargetMode = "title" | "description" | "both";
export type ToneMode = "warm" | "professional" | "faith" | "celebratory";

export interface FallbackCopyInput {
  target: TargetMode;
  category: string;
  categoryLabel: string;
  draftName: string;
  draftDescription: string;
  hint: string;
  tone: ToneMode;
  goalLabel: string | null;
  shareLabel: string | null;
  frequency: string;
  endDate: string;
  excludeTitles?: string[];
  excludeDescriptions?: string[];
}

export const GROUP_NAME_MAX_LENGTH = 35;
export const GROUP_DESCRIPTION_MAX_LENGTH = 500;
export const GROUP_DESCRIPTION_MAX_LINES = 8;

const DISALLOWED_NAME_CHARS = /[\p{Cc}\p{Cf}<>@#$%*/\\|{}[\]^=;:?"`~+!()_]/gu;
const DISALLOWED_DESC_CHARS = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\p{Cf}<>{}\\]|`/gu;
const URL_PATTERN =
  /(https?:\/\/\S+|www\.\S+|\b[a-z0-9-]+\.(com|ng|net|org|io|co|me|ly|xyz|app|site|link|gg)\b)/gi;

export function visibleLength(text: string): number {
  return Array.from(text.replace(/[\uFE0E\uFE0F]/g, "")).length;
}

export function sanitizeTitle(raw: string): string | null {
  if (typeof raw !== "string") return null;
  let s = raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(URL_PATTERN, " ")
    .replace(/\*\*/g, "")
    .replace(DISALLOWED_NAME_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (visibleLength(s) > GROUP_NAME_MAX_LENGTH) {
    const chars = Array.from(s);
    let cut = "";
    for (const ch of chars) {
      const next = cut + ch;
      if (visibleLength(next) > GROUP_NAME_MAX_LENGTH) break;
      cut = next;
    }
    const lastSpace = cut.lastIndexOf(" ");
    s = (lastSpace >= 12 ? cut.slice(0, lastSpace) : cut).replace(/[\s&.,-]+$/, "").trim();
  }

  if (visibleLength(s) < 3) return null;
  if ((s.match(/[A-Za-z]/g) || []).length < 2) return null;
  return s;
}

export function sanitizeDescription(raw: string): string | null {
  if (typeof raw !== "string") return null;
  let s = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(URL_PATTERN, "")
    .replace(DISALLOWED_DESC_CHARS, "")
    .replace(/(.)\1{9,}/gu, "$1$1$1")
    .replace(/[ ]{3,}/g, " ")
    .replace(/[ ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const lines = s.split("\n").slice(0, GROUP_DESCRIPTION_MAX_LINES);
  s = lines.join("\n").trim();

  if (visibleLength(s) > GROUP_DESCRIPTION_MAX_LENGTH) {
    const chars = Array.from(s);
    let cut = "";
    for (const ch of chars) {
      const next = cut + ch;
      if (visibleLength(next) > GROUP_DESCRIPTION_MAX_LENGTH - 1) break;
      cut = next;
    }
    const lastStop = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("!"), cut.lastIndexOf(" "));
    s = (lastStop >= 120 ? cut.slice(0, lastStop) : cut).trim();
    if (!/[.!?]$/.test(s)) s += ".";
  }

  if ((s.match(/[A-Za-z0-9]/g) || []).length < 3) return null;
  return s;
}

function formatReadableDate(iso: string): string | null {
  const clean = iso.trim();
  if (!clean) return null;
  const parsed = new Date(clean.length === 10 ? `${clean}T12:00:00Z` : clean);
  if (Number.isNaN(parsed.getTime())) return clean;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[parsed.getUTCMonth()]} ${parsed.getUTCDate()}, ${parsed.getUTCFullYear()}`;
}

function formatFrequencyPhrase(freq: string): string {
  const f = freq.trim().toLowerCase();
  if (f === "daily") return "daily";
  if (f === "weekly") return "weekly";
  if (f === "biweekly" || f === "bi-weekly") return "bi-weekly";
  if (f === "monthly") return "monthly";
  if (f === "quarterly") return "quarterly";
  if (f === "one-time" || f === "onetime" || f === "once") return "one-time";
  return "flexible";
}

function randomShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    let rand = Math.random();
    try {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      rand = buf[0] / 4294967296;
    } catch {
      // fallback to Math.random
    }
    const j = Math.floor(rand * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const TRAILING_POOL_WORDS =
  /\b(contribution|contributions|fund|funds|pool|pools|savings|saving|circle|pot|treasury|group|drive|support|collection|kitty|account)\b/gi;

function extractSubjectAnchor(draftName: string, hint: string): string | null {
  const raw = (draftName || "").trim();
  if (raw) {
    const stripped = raw
      .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F]/gu, "")
      .replace(/[^A-Za-z0-9 '&.-]/g, " ")
      .replace(TRAILING_POOL_WORDS, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (stripped.length >= 2) {
      return stripped.split(" ").slice(0, 3).join(" ").replace(/['&.-]+$/, "").trim();
    }
  }

  const h = (hint || "").trim();
  if (!h) return null;

  // Try extracting named subjects like "Umar & Aisha", "Kano Street", "Class of 2018"
  const pairMatch = h.match(/\b([A-Z][a-z]{1,14}\s*(?:&|and)\s*[A-Z][a-z]{1,14})\b/);
  if (pairMatch) return pairMatch[1].replace(/\band\b/i, "&");

  const possessiveMatch = h.match(/\b([A-Z][a-z]{1,14}(?:\s+[A-Z][a-z]{1,14})?)'s\b/);
  if (possessiveMatch) return `${possessiveMatch[1]}'s`;

  const classMatch = h.match(/\b(Class\s+of\s+\d{2,4}|Set\s+of\s+\d{2,4})\b/i);
  if (classMatch) return classMatch[1];

  const cleanHint = h
    .replace(/^(we are|we're|this is|raising money for|saving for|collecting for|pooling for|for|to support|to help|our)\s+/i, "")
    .replace(/[^A-Za-z0-9 '&.-]/g, " ")
    .replace(TRAILING_POOL_WORDS, " ")
    .replace(/\s+/g, " ")
    .trim();

  const words = cleanHint.split(" ").filter((w) => w.length > 1).slice(0, 3);
  if (words.length === 0) return null;
  const titled = words
    .map((w) => (w.length <= 2 && w === w.toLowerCase() ? w : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
  return titled.length >= 3 && titled.length <= 22 ? titled : null;
}

type CategoryKey =
  | "personal"
  | "family"
  | "community"
  | "business"
  | "event"
  | "education"
  | "charity"
  | "health"
  | "travel"
  | "investment"
  | "emergency"
  | "wedding"
  | "birthday"
  | "funeral"
  | "religious"
  | "sports"
  | "entertainment"
  | "housing"
  | "other"
  | "sub_nikkah"
  | "sub_borehole"
  | "sub_islamic"
  | "sub_church"
  | "sub_baby"
  | "sub_ajo";

interface CategoryBank {
  standaloneTitles: string[];
  subjectPatterns: Array<(subject: string) => string>;
  purposes: string[];
  warmOpeners: string[];
  proOpeners: string[];
  faithOpeners: string[];
  celebratoryOpeners: string[];
}

function detectThemeKey(category: string, combinedText: string): CategoryKey {
  const text = combinedText.toLowerCase();
  if (/\b(nikkah|nikah|walima|fatiha|bride|groom|aso\s*ebi|bridal|wedding)\b/.test(text)) {
    return /\b(nikkah|nikah|walima|fatiha)\b/.test(text) ? "sub_nikkah" : "wedding";
  }
  if (/\b(borehole|solar|inverter|transformer|street\s*light|estate\s*road|drainage|security\s*gate)\b/.test(text)) {
    return "sub_borehole";
  }
  if (/\b(masjid|mosque|ramadan|iftar|sadaqah|zakat|sallah|eid|islamiyya|madrasa|umrah|hajj)\b/.test(text)) {
    return "sub_islamic";
  }
  if (/\b(church|chapel|choir|harvest|pastor|ministry|parish|fellowship|crusade|youth\s*camp)\b/.test(text)) {
    return "sub_church";
  }
  if (/\b(naming|newborn|baby\s*shower|dedication|maternity|bundle\s*of\s*joy)\b/.test(text)) {
    return "sub_baby";
  }
  if (/\b(ajo|esusu|adashe|osusu|thrift|rotational|cooperative\s*savings)\b/.test(text)) {
    return "sub_ajo";
  }

  const normalized = category.trim().toLowerCase() as CategoryKey;
  if (normalized in CATEGORY_BANKS) return normalized;
  return "other";
}

const CATEGORY_BANKS: Record<CategoryKey, CategoryBank> = {
  wedding: {
    standaloneTitles: [
      "Wedding Celebration Fund",
      "Happily Ever After Pool",
      "Marriage Blessing Circle",
      "Wedding Gift & Reception",
      "Couple's New Home Fund",
      "Joyful Union Support",
      "Wedding Toast & Gift Pot",
      "Celebration of Love Pool",
    ],
    subjectPatterns: [
      (s) => `${s} Wedding Fund`,
      (s) => `${s} Wedding Pool`,
      (s) => `${s} Big Day Gift`,
      (s) => `${s} Marriage Support`,
      (s) => `${s} Celebration Pot`,
      (s) => `Celebrating ${s}`,
    ],
    purposes: [
      "celebrating this special union and supporting the couple's wedding plans",
      "putting together a memorable wedding gift and reception support for the couple",
      "standing beside the couple as they prepare to begin their new home together",
    ],
    warmOpeners: [
      "Join family and close friends in celebrating a beautiful new chapter.",
      "Let's come together to shower the couple with love and practical support for their big day.",
      "Every gift here helps make this wedding celebration warm, joyful, and stress-free.",
    ],
    proOpeners: [
      "Official wedding contribution pool created to coordinate gifts and event support transparently.",
      "Organized contribution ledger for wedding preparations and couple support.",
      "Centralized wedding fund so family and friends can contribute seamlessly from anywhere.",
    ],
    faithOpeners: [
      "With gratitude and prayers for a blessed home, we are pooling support for this joyous union.",
      "May this marriage be filled with peace and barakah. Join us in supporting the couple's wedding.",
      "Let us honour this blessed union together with heartfelt prayers and generous support.",
    ],
    celebratoryOpeners: [
      "Wedding bells are ringing! Let's rally together to make this big day truly unforgettable.",
      "Love is in the air — join the celebration circle and be part of the couple's special gift.",
      "It's celebration time! Pool in with friends and family to give the newlyweds an amazing send-off.",
    ],
  },
  sub_nikkah: {
    standaloneTitles: [
      "Nikkah & Walima Support",
      "Blessed Union Fund",
      "Nikkah Celebration Pool",
      "Walima & Home Gift Pot",
      "Nikkah Support Circle",
      "Couple's Barakah Fund",
    ],
    subjectPatterns: [
      (s) => `${s} Nikkah Fund`,
      (s) => `${s} Walima Pool`,
      (s) => `${s} Wedding Support`,
      (s) => `${s} Nikkah Gift`,
      (s) => `${s} Blessed Union`,
    ],
    purposes: [
      "supporting the Nikkah ceremony, Walima reception, and the couple's new beginning",
      "contributing toward a joyful, dignified Nikkah and family gift",
    ],
    warmOpeners: [
      "Friends and family are coming together to support this joyous Nikkah and Walima.",
      "Join us in celebrating the couple and easing the preparations for their Nikkah day.",
    ],
    proOpeners: [
      "Dedicated contribution pool for coordinating Nikkah and Walima support with clear records.",
      "Structured support ledger for family and well-wishers contributing to the Nikkah ceremony.",
    ],
    faithOpeners: [
      "Alhamdulillah for this blessed union. Join us in supporting the Nikkah and praying for a peaceful home.",
      "May Allah bless this marriage with love, sakinah, and abundance. Every contribution means so much.",
    ],
    celebratoryOpeners: [
      "A joyful Nikkah is on the way! Let's pool together to honour the couple in style.",
      "Let's celebrate this beautiful Nikkah together — chip in with family and friends.",
    ],
  },
  birthday: {
    standaloneTitles: [
      "Birthday Surprise Pool",
      "Milestone Birthday Gift",
      "Birthday Toast & Dinner",
      "Celebration Gift Circle",
      "Birthday Tribute Fund",
      "Special Day Gift Pot",
      "Cheers & Presents Pool",
    ],
    subjectPatterns: [
      (s) => `${s} Birthday Gift`,
      (s) => `${s} Birthday Pool`,
      (s) => `${s} Birthday Bash`,
      (s) => `${s} Surprise Fund`,
      (s) => `Cheers to ${s}`,
    ],
    purposes: [
      "putting together a thoughtful birthday gift and celebration",
      "giving our celebrant a memorable milestone birthday surprise",
    ],
    warmOpeners: [
      "Let's come together to celebrate someone who means so much to all of us.",
      "A small contribution from each of us goes a long way toward a truly thoughtful birthday surprise.",
    ],
    proOpeners: [
      "Coordinated birthday gift pool for colleagues and friends to contribute cleanly in one place.",
      "Shared birthday collection with transparent tracking for every contributor.",
    ],
    faithOpeners: [
      "Thankful for another year of life and grace — join us in honouring our celebrant with a special gift.",
      "Let us celebrate this new year of life with gratitude, prayers, and a shared gift of appreciation.",
    ],
    celebratoryOpeners: [
      "Time to pop the confetti! Let's pool together for an unforgettable birthday surprise.",
      "Another trip around the sun deserves a proper celebration — chip in for the birthday gift and hangout.",
    ],
  },
  funeral: {
    standaloneTitles: [
      "Condolence & Burial Fund",
      "Family Tribute Support",
      "Final Respects Pool",
      "Bereavement Care Fund",
      "Memorial Support Circle",
      "Standing With the Family",
    ],
    subjectPatterns: [
      (s) => `${s} Memorial Fund`,
      (s) => `${s} Family Support`,
      (s) => `${s} Tribute Pool`,
      (s) => `${s} Condolence Fund`,
      (s) => `Honouring ${s}`,
    ],
    purposes: [
      "supporting the bereaved family with burial arrangements and immediate needs",
      "offering collective comfort, condolence support, and practical assistance to the family",
    ],
    warmOpeners: [
      "In this difficult season, let us stand beside the family with love and practical support.",
      "We are coming together as friends, colleagues, and community to ease the family's burden during this loss.",
    ],
    proOpeners: [
      "Official condolence and bereavement support pool to coordinate assistance transparently for the family.",
      "Centralized tribute and burial support ledger so every contribution reaches the family clearly.",
    ],
    faithOpeners: [
      "May the departed rest in eternal peace and may God comfort the family. Please join us in supporting them.",
      "With heartfelt prayers and deepest sympathy, we are pooling support to stand by the family at this time.",
    ],
    celebratoryOpeners: [
      "Honouring a life well lived — join friends and family in supporting a dignified farewell and tribute.",
      "Let us celebrate a cherished legacy by standing firmly with the family during the memorial arrangements.",
    ],
  },
  family: {
    standaloneTitles: [
      "Family Unity Treasury",
      "Family Support Circle",
      "Home & Kinship Fund",
      "Family Care Reserve",
      "Household Upkeep Pool",
      "Family Milestone Pot",
      "Together Family Fund",
    ],
    subjectPatterns: [
      (s) => `${s} Family Fund`,
      (s) => `${s} Family Pool`,
      (s) => `${s} Kinship Pot`,
      (s) => `${s} Home Reserve`,
      (s) => `${s} Family Support`,
    ],
    purposes: [
      "keeping our family finances organized and ready for shared responsibilities",
      "pooling family contributions cleanly for home projects, upkeep, and mutual support",
    ],
    warmOpeners: [
      "Family is stronger when we plan and carry responsibilities together.",
      "A shared home pool so every sibling and relative can contribute easily and stay updated.",
    ],
    proOpeners: [
      "Structured family treasury designed for clear contributions, transparent records, and accountable spending.",
      "Centralized family pool keeping every contribution and milestone visible to all members.",
    ],
    faithOpeners: [
      "Grateful for the gift of family — let us continue caring for one another with unity and transparency.",
      "May peace and provision abide in our home as we pool resources together for our family's wellbeing.",
    ],
    celebratoryOpeners: [
      "Here's to making big family moments happen together — chip in and watch our goal grow.",
      "Team family in action! Let's build this pool together for our upcoming family plans.",
    ],
  },
  community: {
    standaloneTitles: [
      "Community Impact Fund",
      "Neighbourhood Progress",
      "Shared Development Pool",
      "Community Action Pot",
      "Estate Upgrade Fund",
      "Local Project Treasury",
      "Better Together Pool",
    ],
    subjectPatterns: [
      (s) => `${s} Project Fund`,
      (s) => `${s} Upgrade Pool`,
      (s) => `${s} Community Pot`,
      (s) => `${s} Action Fund`,
      (s) => `${s} Impact Pool`,
    ],
    purposes: [
      "funding shared neighbourhood improvements that benefit every resident",
      "delivering our community project with full financial transparency for every contributor",
    ],
    warmOpeners: [
      "Real change starts right on our street when neighbours pull in the same direction.",
      "When every household contributes its part, we can deliver lasting improvements for our whole community.",
    ],
    proOpeners: [
      "Transparent community project pool with live contribution tracking and accountable disbursement.",
      "Official resident development fund created to finance and track our shared infrastructure target.",
    ],
    faithOpeners: [
      "Serving our neighbours is a shared blessing — join us in building something lasting for everyone here.",
      "Let us unite in goodwill and stewardship to uplift our community together.",
    ],
    celebratoryOpeners: [
      "Let's make our neighbourhood proud! Pool in with neighbours to bring this project to life.",
      "Big progress ahead for our community — every contribution moves us closer to completion.",
    ],
  },
  sub_borehole: {
    standaloneTitles: [
      "Clean Water & Power Fund",
      "Estate Infrastructure Pot",
      "Borehole & Solar Pool",
      "Street Upgrade Treasury",
      "Community Utility Fund",
      "Power & Water Project",
    ],
    subjectPatterns: [
      (s) => `${s} Project Fund`,
      (s) => `${s} Utility Pool`,
      (s) => `${s} Upgrade Fund`,
      (s) => `${s} Estate Pool`,
    ],
    purposes: [
      "completing our shared infrastructure upgrade reliably and on schedule",
      "pooling resident contributions for essential power, water, or road works with open books",
    ],
    warmOpeners: [
      "Reliable amenities make everyday life easier for every home on our street.",
      "Let's join hands as residents to complete this essential upgrade once and for all.",
    ],
    proOpeners: [
      "Dedicated infrastructure project pool with real-time contribution records and transparent payout governance.",
      "Resident project treasury set up to collect, track, and disburse funds strictly for approved works.",
    ],
    faithOpeners: [
      "Providing lasting benefit for our neighbours is a rewarding legacy — thank you for contributing.",
      "Let us come together with sincerity and unity to deliver this vital amenity for our community.",
    ],
    celebratoryOpeners: [
      "Upgrade season is here! Let's rally every resident and get this project across the finish line.",
      "Together we can solve this for good — contribute your share and track progress live.",
    ],
  },
  religious: {
    standaloneTitles: [
      "Faith Outreach Fund",
      "Worship Centre Project",
      "Fellowship Support Pool",
      "Charity & Welfare Pot",
      "Thanksgiving Project",
      "Community Faith Drive",
    ],
    subjectPatterns: [
      (s) => `${s} Outreach Fund`,
      (s) => `${s} Faith Project`,
      (s) => `${s} Welfare Pool`,
      (s) => `${s} Support Drive`,
    ],
    purposes: [
      "advancing our fellowship project, outreach programme, and community welfare",
      "supporting our place of worship and charitable mission with open stewardship",
    ],
    warmOpeners: [
      "Together in faith and service, every cheerful contribution helps our community thrive.",
      "Join fellow members in supporting this meaningful initiative for our congregation and neighbours.",
    ],
    proOpeners: [
      "Accountable faith-community contribution ledger ensuring clear stewardship of every Naira given.",
      "Transparent project pool for members supporting our upcoming outreach and facility goals.",
    ],
    faithOpeners: [
      "With grateful hearts, we invite you to partner in this noble cause. May every generous hand be richly blessed.",
      "Nothing given in sincerity is ever too small. Let us build this work of service together in faith.",
    ],
    celebratoryOpeners: [
      "A joyful season of giving and impact! Join our fellowship as we bring this vision to life.",
      "Let's celebrate what faith and unity can accomplish — contribute and follow every milestone live.",
    ],
  },
  sub_islamic: {
    standaloneTitles: [
      "Sadaqah & Outreach Fund",
      "Masjid Development Pool",
      "Ramadan & Welfare Drive",
      "Ummah Care & Relief Pot",
      "Community Sadaqah Pool",
      "Masjid Project Treasury",
    ],
    subjectPatterns: [
      (s) => `${s} Sadaqah Fund`,
      (s) => `${s} Masjid Pool`,
      (s) => `${s} Welfare Fund`,
      (s) => `${s} Outreach Pot`,
    ],
    purposes: [
      "supporting this charitable cause and community benefit with complete amanah (trust)",
      "funding our Masjid, Ramadan welfare, or outreach initiative with open, verifiable records",
    ],
    warmOpeners: [
      "Let us join hands to support our community and make a lasting difference together.",
      "Every contribution — big or small — brings comfort and benefit to those who need it most.",
    ],
    proOpeners: [
      "Transparent community stewardship pool maintaining clear records for every contributor and disbursement.",
      "Dedicated project fund ensuring accountability and full visibility from collection to execution.",
    ],
    faithOpeners: [
      "Bismillah. Join us in earning lasting reward (Sadaqah Jariyah) by contributing to this worthy cause.",
      "May Allah accept every contribution, multiply your provision, and make this project a source of mercy.",
    ],
    celebratoryOpeners: [
      "Let's come together in the spirit of generosity and community — watch our shared impact grow live.",
      "A wonderful opportunity to give together and uplift our community this season.",
    ],
  },
  sub_church: {
    standaloneTitles: [
      "Church Project & Harvest",
      "Ministry Outreach Pool",
      "Fellowship Welfare Fund",
      "Sanctuary Upgrade Pot",
      "Kingdom Impact Drive",
      "Choir & Youth Fund",
    ],
    subjectPatterns: [
      (s) => `${s} Ministry Fund`,
      (s) => `${s} Outreach Pool`,
      (s) => `${s} Project Pot`,
      (s) => `${s} Harvest Fund`,
    ],
    purposes: [
      "supporting our church project, outreach mission, and fellowship welfare",
      "advancing our ministry goal with clear records and transparent stewardship",
    ],
    warmOpeners: [
      "Let's unite as one church family to support this project and bless our community.",
      "Every cheerful giver plays a vital part in bringing this fellowship vision to reality.",
    ],
    proOpeners: [
      "Official fellowship project pool designed for accountable giving and clear progress tracking.",
      "Transparent ministry contribution ledger so members can give easily and verify progress anytime.",
    ],
    faithOpeners: [
      "To God be the glory as we partner together in service. May your generous seed be richly rewarded.",
      "In gratitude and unity of faith, let us sow together toward this project and community outreach.",
    ],
    celebratoryOpeners: [
      "It's harvest and impact season! Join the church family in reaching this joyful milestone together.",
      "Let's make this programme unforgettable — contribute with your unit and follow our progress live.",
    ],
  },
  sub_baby: {
    standaloneTitles: [
      "Baby Welcome & Naming",
      "Newborn Blessing Pool",
      "Baby Dedication Gift",
      "Little One Welcome Pot",
      "Naming Ceremony Fund",
      "New Parents Support",
    ],
    subjectPatterns: [
      (s) => (/\bbaby\b/i.test(s) ? `${s} Welcome Gift` : `${s} Baby Gift`),
      (s) => `${s} Naming Pool`,
      (s) => (/\bbaby\b/i.test(s) ? `Welcome ${s}` : `Welcome Baby ${s}`),
      (s) => `${s} Family Gift`,
    ],
    purposes: [
      "welcoming the newest bundle of joy and supporting the proud parents",
      "pooling together a thoughtful group gift for the baby's naming or dedication",
    ],
    warmOpeners: [
      "A precious new arrival deserves a warm welcome from everyone who loves the family.",
      "Join friends and loved ones in celebrating the newborn and gifting the proud parents.",
    ],
    proOpeners: [
      "Coordinated baby gift pool for friends and colleagues to contribute effortlessly in one place.",
      "Shared naming and welcome fund with clear contributor tracking.",
    ],
    faithOpeners: [
      "Thanking God for the precious gift of a healthy baby — join us in blessing the child and parents.",
      "May this little one grow in wisdom, health, and joy. Let's come together to celebrate this blessing.",
    ],
    celebratoryOpeners: [
      "Baby is here! Let's shower the little one and proud parents with love and a wonderful gift.",
      "Welcome to the world, little star! Chip in with the crew for the naming celebration gift.",
    ],
  },
  sub_ajo: {
    standaloneTitles: [
      "Trusted Thrift Circle",
      "Monthly Savings Squad",
      "Cooperative Ajo Pool",
      "Disciplined Thrift Pot",
      "Smart Adashe Circle",
      "Group Thrift Treasury",
    ],
    subjectPatterns: [
      (s) => `${s} Thrift Pool`,
      (s) => `${s} Ajo Circle`,
      (s) => `${s} Savings Club`,
      (s) => `${s} Adashe Pot`,
    ],
    purposes: [
      "running our rotational thrift savings with zero guesswork and transparent records",
      "keeping our group savings disciplined, punctual, and verifiable for every member",
    ],
    warmOpeners: [
      "Saving together keeps all of us consistent and accountable month after month.",
      "No more chasing screenshots in group chats — every thrift contribution is tracked automatically here.",
    ],
    proOpeners: [
      "Structured cooperative savings pool with verifiable contribution history and transparent payout rules.",
      "Digital thrift ledger built for punctual contributions, clear balances, and zero disputes.",
    ],
    faithOpeners: [
      "Built on honesty, trust, and mutual uplift — let us stay faithful to our shared savings commitment.",
      "May our disciplined saving bring peace of mind and steady growth to every member.",
    ],
    celebratoryOpeners: [
      "Consistency pays off! Let's stay locked in and hit every savings milestone together.",
      "Leveling up our finances as a squad — contribute on schedule and watch the pot grow.",
    ],
  },
  business: {
    standaloneTitles: [
      "Business Growth Syndicate",
      "Venture Capital Pool",
      "SME Expansion Treasury",
      "Cooperative Stock Fund",
      "Founders Seed Pool",
      "Joint Trade Capital",
      "Business Equipment Fund",
    ],
    subjectPatterns: [
      (s) => `${s} Capital Pool`,
      (s) => `${s} Growth Fund`,
      (s) => `${s} Venture Pot`,
      (s) => `${s} Expansion Fund`,
      (s) => `${s} Seed Pool`,
    ],
    purposes: [
      "pooling working capital for stock, equipment, or business expansion with clear partner records",
      "coordinating partner equity or cooperative funding under transparent disbursement controls",
    ],
    warmOpeners: [
      "Great businesses grow faster when trusted partners pool resources and build together.",
      "Let's back this venture cleanly with every partner's contribution recorded from day one.",
    ],
    proOpeners: [
      "Dedicated capital pool for partners and stakeholders with real-time ledger visibility and governance.",
      "Structured business funding account ensuring disciplined capital mobilization and transparent payouts.",
    ],
    faithOpeners: [
      "Committed to integrity and diligent work — join us in funding this venture with trust and accountability.",
      "May this enterprise prosper and create lasting value for everyone involved.",
    ],
    celebratoryOpeners: [
      "Big moves in the making! Let's pool our capital and launch this next stage of growth.",
      "Building something remarkable together — contribute your tranche and track our target live.",
    ],
  },
  investment: {
    standaloneTitles: [
      "Co-Investment Syndicate",
      "Wealth Builders Circle",
      "Joint Asset Pool",
      "Property & Land Fund",
      "Smart Capital Club",
      "Long-Term Growth Pool",
    ],
    subjectPatterns: [
      (s) => `${s} Capital Club`,
      (s) => `${s} Asset Pool`,
      (s) => `${s} Syndicate Fund`,
      (s) => `${s} Growth Circle`,
    ],
    purposes: [
      "mobilizing joint capital toward high-value assets with full partner transparency",
      "building collective wealth through disciplined contributions and democratic payout approvals",
    ],
    warmOpeners: [
      "What feels big alone becomes achievable when a trusted circle invests together.",
      "Pool your capital with like-minded partners and track every tranche transparently.",
    ],
    proOpeners: [
      "Structured co-investment treasury with real-time contribution auditing and member voting controls.",
      "Partner capital mobilization pool built for clear ownership tracking and accountable execution.",
    ],
    faithOpeners: [
      "Stewardship and patience build lasting prosperity — let us invest wisely and transparently together.",
      "Grounded in honesty and shared accountability as we build toward our joint investment goal.",
    ],
    celebratoryOpeners: [
      "Future-focused and ready to grow! Let's pool our stakes and lock in this opportunity together.",
      "Turning big goals into owned assets — chip in your share and follow our progress live.",
    ],
  },
  education: {
    standaloneTitles: [
      "Tuition & Books Support",
      "Education Scholarship Pot",
      "School Fees Reserve",
      "Academic Excellence Fund",
      "Graduation Readiness Pool",
      "Student Support Circle",
    ],
    subjectPatterns: [
      (s) => `${s} Tuition Fund`,
      (s) => `${s} Education Pool`,
      (s) => `${s} Study Support`,
      (s) => `${s} Scholarship Pot`,
    ],
    purposes: [
      "supporting tuition, exam registration, and essential learning materials",
      "investing in education so financial hurdles never stand in the way of potential",
    ],
    warmOpeners: [
      "Investing in education opens doors that last a lifetime.",
      "Let's come together to ease the school fees and support a bright academic journey.",
    ],
    proOpeners: [
      "Dedicated education fund tracking every contribution transparently toward tuition and academic expenses.",
      "Structured scholarship and fees pool with clear target milestones and accountable disbursement.",
    ],
    faithOpeners: [
      "Knowledge is a lasting gift — thank you for sowing into this student's education and future.",
      "May this academic journey be crowned with excellence. Every contribution is deeply appreciated.",
    ],
    celebratoryOpeners: [
      "Cheering on big dreams and graduation goals! Join us in funding this academic milestone.",
      "Let's back brilliance together — every contribution brings the finish line closer.",
    ],
  },
  charity: {
    standaloneTitles: [
      "Helping Hands Outreach",
      "Community Relief Drive",
      "Kindness & Care Fund",
      "Compassion Aid Pool",
      "Food & Support Drive",
      "Hope & Relief Treasury",
    ],
    subjectPatterns: [
      (s) => `${s} Relief Fund`,
      (s) => `${s} Care Drive`,
      (s) => `${s} Outreach Pool`,
      (s) => `${s} Aid Circle`,
    ],
    purposes: [
      "delivering timely relief, essentials, and care directly to people who need it most",
      "turning collective generosity into transparent, measurable community impact",
    ],
    warmOpeners: [
      "Kindness multiplies when we pool our efforts for those who need a helping hand.",
      "No donation is too small — together we can bring real relief and smiles to our community.",
    ],
    proOpeners: [
      "Transparent charitable drive with live donation totals and accountable impact disbursement.",
      "Public outreach fund ensuring every Naira donated is visible and directed strictly to relief.",
    ],
    faithOpeners: [
      "Giving to uplift others brings grace to both giver and receiver. Thank you for opening your heart.",
      "Let us share our blessings with compassion and integrity so every family reached feels cared for.",
    ],
    celebratoryOpeners: [
      "Let's spark joy and make a real difference together! Every contribution powers our outreach.",
      "Goodness in action — join this drive and watch how much we can accomplish side by side.",
    ],
  },
  health: {
    standaloneTitles: [
      "Medical Care Support",
      "Hospital Bill Relief",
      "Recovery & Wellness Fund",
      "Health Support Circle",
      "Treatment Care Drive",
      "Healing Hands Pool",
    ],
    subjectPatterns: [
      (s) => `${s} Medical Fund`,
      (s) => `${s} Care Support`,
      (s) => `${s} Recovery Pool`,
      (s) => `${s} Health Drive`,
    ],
    purposes: [
      "covering hospital bills, medication, and recovery care without delay",
      "rallying practical financial support so the focus stays fully on healing and recovery",
    ],
    warmOpeners: [
      "Health comes first, and no one should have to face medical bills alone.",
      "We are coming together to support urgent medical care and a smooth, peaceful recovery.",
    ],
    proOpeners: [
      "Dedicated medical support fund created to coordinate treatment contributions with complete transparency.",
      "Accountable healthcare relief pool ensuring funds are tracked clearly and disbursed promptly.",
    ],
    faithOpeners: [
      "Praying for complete healing and renewed strength — please join us in supporting this medical care.",
      "May God grant swift recovery and reward every compassionate hand that contributes today.",
    ],
    celebratoryOpeners: [
      "Rallying for a strong recovery! Every contribution brings peace of mind and better care.",
      "Standing together for health and renewed strength — chip in and share with loved ones.",
    ],
  },
  emergency: {
    standaloneTitles: [
      "Rapid Relief Reserve",
      "Urgent Support Pool",
      "Standby Care Fund",
      "Emergency Aid Circle",
      "Quick Response Pot",
      "Safety Net Treasury",
    ],
    subjectPatterns: [
      (s) => `${s} Relief Pool`,
      (s) => `${s} Urgent Fund`,
      (s) => `${s} Care Reserve`,
      (s) => `${s} Aid Fund`,
    ],
    purposes: [
      "providing fast, coordinated financial relief during an unexpected need",
      "keeping an accessible safety net ready so urgent situations are handled promptly",
    ],
    warmOpeners: [
      "Unexpected moments happen — showing up quickly for each other makes all the difference.",
      "Let's rally together right away to provide steady support and immediate relief.",
    ],
    proOpeners: [
      "Rapid-response support pool structured for transparent collection and prompt, verified disbursement.",
      "Dedicated emergency reserve with real-time tracking so every contributor sees the impact.",
    ],
    faithOpeners: [
      "In times of sudden trial, standing by one another is a true blessing. Thank you for lending a hand.",
      "Praying for ease and swift resolution as we pool urgent support together.",
    ],
    celebratoryOpeners: [
      "Stronger together when it counts most — let's hit this relief target swiftly as a team.",
      "Every swift contribution brings immediate comfort and momentum.",
    ],
  },
  travel: {
    standaloneTitles: [
      "Group Getaway Savings",
      "Holiday & Flights Pool",
      "Weekend Escape Pot",
      "Reunion Travel Fund",
      "Crew Vacation Treasury",
      "Detty December Pool",
    ],
    subjectPatterns: [
      (s) => `${s} Trip Fund`,
      (s) => `${s} Travel Pool`,
      (s) => `${s} Getaway Pot`,
      (s) => `${s} Vacation Fund`,
    ],
    purposes: [
      "locking in flights, accommodation, and shared trip expenses ahead of time",
      "making our group getaway smooth, affordable, and stress-free for everyone",
    ],
    warmOpeners: [
      "The best trips are the ones that actually make it out of the group chat!",
      "Let's save bit by bit together so flights, stays, and activities are sorted well in advance.",
    ],
    proOpeners: [
      "Shared travel budget pool to coordinate group bookings, lodging, and logistics cleanly.",
      "Transparent trip savings ledger keeping every traveller's payments organized in one place.",
    ],
    faithOpeners: [
      "Looking forward to refreshing rest, safe journeys, and joyful fellowship on this trip.",
      "Planning our journey together with clarity and peace of mind for every traveller.",
    ],
    celebratoryOpeners: [
      "Bags packed, vibes ready! Let's fund this trip together and make memories that last forever.",
      "No last-minute rush — chip in for our group getaway and watch the countdown begin.",
    ],
  },
  event: {
    standaloneTitles: [
      "Event Hosting Treasury",
      "Reunion Planning Pool",
      "Annual Hangout Fund",
      "Programme Budget Pot",
      "Gathering & Venue Fund",
      "Event Committee Pool",
    ],
    subjectPatterns: [
      (s) => `${s} Event Fund`,
      (s) => `${s} Reunion Pool`,
      (s) => `${s} Hosting Pot`,
      (s) => `${s} Planning Fund`,
    ],
    purposes: [
      "covering venue, catering, logistics, and hospitality for our upcoming event",
      "keeping our event budget transparent and easy for every attendee to contribute to",
    ],
    warmOpeners: [
      "Great gatherings happen when everyone pitches in smoothly ahead of the big day.",
      "Let's pool our contributions cleanly so the planning committee can deliver a memorable event.",
    ],
    proOpeners: [
      "Official event budget pool with real-time tracking for dues, sponsorships, and vendor payouts.",
      "Centralized programme treasury ensuring full financial clarity for organizers and attendees.",
    ],
    faithOpeners: [
      "Grateful for the chance to gather in unity — thank you for contributing toward a smooth event.",
      "Let us prepare diligently and joyfully so every guest is warmly welcomed.",
    ],
    celebratoryOpeners: [
      "It's going to be a standout event! Chip in early so we can lock down the venue and vibes.",
      "Countdown is on — let's hit our event budget together and host something unforgettable.",
    ],
  },
  sports: {
    standaloneTitles: [
      "Team Kit & Jersey Fund",
      "Matchday & League Pool",
      "Club Treasury & Gear",
      "Tournament Travel Pot",
      "Pitch & Training Fund",
      "Squad Dues Pool",
    ],
    subjectPatterns: [
      (s) => `${s} Team Fund`,
      (s) => `${s} Squad Pool`,
      (s) => `${s} League Pot`,
      (s) => `${s} Club Fund`,
    ],
    purposes: [
      "funding team jerseys, pitch bookings, league registration, and matchday logistics",
      "keeping club dues and tournament expenses organized and visible to every player",
    ],
    warmOpeners: [
      "Teamwork starts off the pitch — let's keep our squad kits and matchday funds sorted together.",
      "Easy dues collection so every player can focus on training and winning.",
    ],
    proOpeners: [
      "Official club treasury for tracking player dues, tournament entry fees, and equipment budgets.",
      "Transparent team fund keeping all squad contributions and payouts clearly accounted for.",
    ],
    faithOpeners: [
      "Playing with discipline, sportsmanship, and unity — thank you for supporting the team.",
      "Wishing our squad strength, safety, and success as we prepare together.",
    ],
    celebratoryOpeners: [
      "Game on! Let's fund our kits, lock in the tournament slot, and bring the trophy home.",
      "Squad goals in motion — drop your dues here and let's get match-ready.",
    ],
  },
  entertainment: {
    standaloneTitles: [
      "Crew Hangout & Dinner",
      "Weekend Vibes Pool",
      "Concert & Tickets Pot",
      "Game Night Treasury",
      "Friends Outing Fund",
      "Dinner & Lounge Pool",
    ],
    subjectPatterns: [
      (s) => `${s} Hangout Pool`,
      (s) => `${s} Crew Pot`,
      (s) => `${s} Outing Fund`,
      (s) => `${s} Vibes Pool`,
    ],
    purposes: [
      "splitting bills smoothly for our hangout, tickets, food, and group fun",
      "making sure our crew outing is fully funded ahead of time with zero awkward bill-chasing",
    ],
    warmOpeners: [
      "Good company deserves stress-free planning — let's pool in early for our next hangout.",
      "Everyone chips in once, no awkward bill-splitting later.",
    ],
    proOpeners: [
      "Shared social outing pool keeping group ticket bookings and reservations neatly organized.",
      "Transparent group budget for coordinating our upcoming social event.",
    ],
    faithOpeners: [
      "Thankful for great friendships and joyful moments together — let's plan a wholesome outing.",
      "Celebrating friendship and fellowship with an organized shared pot.",
    ],
    celebratoryOpeners: [
      "Good times incoming! Chip in with the crew so we can lock down tables, tickets, and vibes.",
      "Let's make this weekend one to remember — drop your share in the pool and get ready.",
    ],
  },
  housing: {
    standaloneTitles: [
      "Rent & Housing Reserve",
      "Home Upgrade Pool",
      "Estate Service Charge",
      "Shared Flat Utility Pot",
      "Power & Diesel Reserve",
      "Apartment Deposit Fund",
    ],
    subjectPatterns: [
      (s) => `${s} Housing Fund`,
      (s) => `${s} Rent Reserve`,
      (s) => `${s} Utility Pool`,
      (s) => `${s} Home Pool`,
    ],
    purposes: [
      "staying ahead of rent, service charges, utilities, or shared home improvements",
      "managing household or tenant contributions cleanly with clear receipts for everyone",
    ],
    warmOpeners: [
      "Planning ahead turns rent and home bills from a headache into a breeze.",
      "A clear shared pool for housemates, family, or neighbours to settle home bills on time.",
    ],
    proOpeners: [
      "Dedicated housing and facility reserve ensuring punctual service-charge and utility management.",
      "Transparent accommodation ledger tracking every resident's contribution toward shared bills.",
    ],
    faithOpeners: [
      "Praying for peace and comfort in our home as we prepare diligently for housing needs.",
      "Working together with honesty and order to keep our home well cared for.",
    ],
    celebratoryOpeners: [
      "New home energy! Let's build this housing reserve steadily and hit our goal ahead of schedule.",
      "Turning home plans into reality — save consistently and watch the target fill up.",
    ],
  },
  personal: {
    standaloneTitles: [
      "Personal Milestone Pot",
      "Target Savings Vault",
      "Smart Goal Reserve",
      "Priority Savings Pool",
      "Dream Project Fund",
      "Steady Growth Pot",
    ],
    subjectPatterns: [
      (s) => `${s} Savings Goal`,
      (s) => `${s} Target Pool`,
      (s) => `${s} Milestone Pot`,
      (s) => `${s} Reserve Fund`,
    ],
    purposes: [
      "staying disciplined and building steadily toward a meaningful personal milestone",
      "setting aside funds consistently in a dedicated pot separate from everyday spending",
    ],
    warmOpeners: [
      "Small, steady steps add up to big wins when your goal has its own dedicated home.",
      "Every deposit brings this personal target closer to reality.",
    ],
    proOpeners: [
      "Structured personal target pool designed for disciplined saving and clear milestone tracking.",
      "Dedicated goal reserve keeping committed savings organized and measurable.",
    ],
    faithOpeners: [
      "Planning diligently and trusting the process — building this goal step by step with gratitude.",
      "Committed to wise stewardship as I save consistently toward this personal milestone.",
    ],
    celebratoryOpeners: [
      "Eyes on the prize! Funding this milestone one deposit at a time until it's 100% done.",
      "Making big personal goals happen — watch the progress bar climb with every deposit.",
    ],
  },
  other: {
    standaloneTitles: [
      "Shared Purpose Treasury",
      "Group Goal Pool",
      "Collective Support Fund",
      "Team Contribution Pot",
      "Joint Milestone Circle",
      "Transparent Group Fund",
    ],
    subjectPatterns: [
      (s) => `${s} Group Fund`,
      (s) => `${s} Support Pool`,
      (s) => `${s} Savings Pot`,
      (s) => `${s} Goal Circle`,
    ],
    purposes: [
      "pooling funds transparently so our group can reach its shared target smoothly",
      "coordinating contributions in one verifiable place with zero manual spreadsheets",
    ],
    warmOpeners: [
      "Everything is easier when we pull together in one clear, transparent space.",
      "Join in and contribute your part — every Naira brings our shared goal closer.",
    ],
    proOpeners: [
      "Organized group contribution pool built for transparent tracking and accountable disbursement.",
      "Centralized treasury giving every member real-time visibility into progress and totals.",
    ],
    faithOpeners: [
      "United in goodwill and trust, let us support this shared goal together with open hearts.",
      "Thank you for standing with us — may every contribution return to you in abundance.",
    ],
    celebratoryOpeners: [
      "Let's make this happen together! Chip in and watch our collective target come to life.",
      "Team effort at its finest — contribute in seconds and follow every milestone live.",
    ],
  },
};

function getToneOpeners(bank: CategoryBank, tone: ToneMode): string[] {
  switch (tone) {
    case "professional":
      return bank.proOpeners;
    case "faith":
      return bank.faithOpeners;
    case "celebratory":
      return bank.celebratoryOpeners;
    default:
      return bank.warmOpeners;
  }
}

const TRUST_CLOSERS: Record<ToneMode, string[]> = {
  warm: [
    "Every contribution is tracked live on CollectiPay — contribute from your wallet or any Nigerian bank app.",
    "All inflows are logged transparently inside CollectiPay so everyone can follow our progress together.",
    "You can chip in straight from any Nigerian bank app or your CollectiPay wallet with instant receipt confirmation.",
  ],
  professional: [
    "All contributions are recorded in real time on CollectiPay with verifiable receipts and transparent payout governance.",
    "Funds are tracked cleanly inside CollectiPay — contribute via bank transfer or wallet with full ledger visibility.",
    "Every Naira contributed is automatically logged and visible to contributors for complete accountability.",
  ],
  faith: [
    "Every Naira is recorded transparently on CollectiPay so we uphold complete trust and accountability. Thank you and God bless.",
    "Contribute easily from any Nigerian bank app or your CollectiPay wallet — every contribution is logged openly with gratitude.",
    "All funds are tracked openly inside CollectiPay to honour the trust of every generous contributor.",
  ],
  celebratory: [
    "Chip in effortlessly from any Nigerian bank app or your CollectiPay wallet and watch our progress bar climb live!",
    "Every contribution shows up live on CollectiPay — let's smash this goal together!",
    "Fast bank transfer or wallet contributions with instant receipts — join in and share with the crew!",
  ],
};

function buildGoalSentence(
  goalLabel: string | null,
  shareLabel: string | null,
  frequency: string,
  endDate: string,
  variant: number
): string {
  const freqPhrase = formatFrequencyPhrase(frequency);
  const niceDate = formatReadableDate(endDate);

  if (goalLabel && shareLabel && niceDate) {
    const opts = [
      `Our target is ${goalLabel} by ${niceDate}, with a suggested ${shareLabel} ${freqPhrase} contribution.`,
      `We are aiming to raise ${goalLabel} before ${niceDate} (${shareLabel} ${freqPhrase} per member, or any comfortable amount).`,
      `Goal: ${goalLabel} by ${niceDate}. Members are encouraged to contribute ${shareLabel} (${freqPhrase}).`,
    ];
    return opts[variant % opts.length];
  }
  if (goalLabel && shareLabel) {
    const opts = [
      `Our shared target is ${goalLabel}, with a suggested ${shareLabel} ${freqPhrase} share per contributor.`,
      `We're pooling ${goalLabel} together (${shareLabel} ${freqPhrase}, or whatever amount works best for you).`,
      `Target goal is ${goalLabel} with a flexible guide of ${shareLabel} ${freqPhrase}.`,
    ];
    return opts[variant % opts.length];
  }
  if (goalLabel && niceDate) {
    const opts = [
      `Our target is ${goalLabel}, and we aim to wrap up contributions by ${niceDate}.`,
      `We are working toward ${goalLabel} ahead of ${niceDate} — every contribution moves the needle.`,
      `Goal: ${goalLabel} by ${niceDate}. Contribute any amount comfortably before the deadline.`,
    ];
    return opts[variant % opts.length];
  }
  if (goalLabel) {
    const opts = [
      `Our target goal is ${goalLabel}, and every contribution brings us closer to the finish line.`,
      `We are pooling ${goalLabel} together so our plan is funded smoothly and on time.`,
      `Together we're aiming for ${goalLabel} — feel free to contribute any amount you're comfortable with.`,
    ];
    return opts[variant % opts.length];
  }
  if (shareLabel) {
    const opts = [
      `Suggested contribution is ${shareLabel} (${freqPhrase}), though any amount you can give is warmly welcomed.`,
      `Members can contribute ${shareLabel} ${freqPhrase} or support with any amount that suits them.`,
    ];
    return opts[variant % opts.length];
  }
  if (niceDate) {
    return `Contributions are open until ${niceDate}, and every amount makes a meaningful difference.`;
  }
  return "Every contribution — big or small — brings our shared goal closer to completion.";
}

function cleanUserDetail(hint: string, draftDescription: string): string | null {
  const raw = (hint || draftDescription || "").trim();
  if (!raw) return null;
  const cleaned = raw
    .replace(URL_PATTERN, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 170);
  if (cleaned.length < 4) return null;
  return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`;
}

function pickUniqueUnseen(
  candidates: string[],
  excludeList: string[] | undefined,
  count: number
): string[] {
  const excluded = new Set((excludeList ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean));
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const c of candidates) {
    const key = c.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(c);
  }

  const unseen = randomShuffle(deduped.filter((c) => !excluded.has(c.trim().toLowerCase())));
  const previouslySeen = randomShuffle(deduped.filter((c) => excluded.has(c.trim().toLowerCase())));
  return [...unseen, ...previouslySeen].slice(0, count);
}

export function buildRichFallbackSuggestions(input: FallbackCopyInput): {
  titles: string[];
  descriptions: string[];
} {
  const combinedContext = `${input.draftName} ${input.hint} ${input.draftDescription} ${input.categoryLabel}`;
  const themeKey = detectThemeKey(input.category, combinedContext);
  const bank = CATEGORY_BANKS[themeKey] ?? CATEGORY_BANKS.other;
  const subject = extractSubjectAnchor(input.draftName, input.hint);

  // Build rich, non-formulaic title candidates
  const rawTitles: string[] = [];
  if (subject) {
    for (const pattern of bank.subjectPatterns) {
      rawTitles.push(pattern(subject));
    }
    // Add tone-specific subject flourishes
    if (input.tone === "celebratory") {
      rawTitles.push(`${subject} Celebration`);
      rawTitles.push(`Cheers to ${subject}`);
    } else if (input.tone === "faith") {
      rawTitles.push(`${subject} Blessing Fund`);
      rawTitles.push(`${subject} Care Circle`);
    } else if (input.tone === "professional") {
      rawTitles.push(`${subject} Treasury`);
      rawTitles.push(`${subject} Project Pool`);
    } else {
      rawTitles.push(`${subject} Support Circle`);
      rawTitles.push(`${subject} Shared Pot`);
    }
  }
  // Always include the category's natural standalone titles for variety on regeneration
  rawTitles.push(...bank.standaloneTitles);

  // If user typed a clean draft name that fits, include a polished version of it
  if (input.draftName && visibleLength(input.draftName) <= GROUP_NAME_MAX_LENGTH) {
    rawTitles.push(input.draftName);
  }

  const sanitizedTitles = rawTitles
    .map((t) => sanitizeTitle(t))
    .filter((t): t is string => Boolean(t));

  const pickedTitles =
    input.target === "description"
      ? []
      : pickUniqueUnseen(sanitizedTitles, input.excludeTitles, 3);

  // Build rich, varied descriptions (8+ distinct structures across openers, purposes, goal phrasing & closers)
  const openers = getToneOpeners(bank, input.tone);
  const altOpeners = getToneOpeners(
    bank,
    input.tone === "warm" ? "professional" : "warm"
  );
  const allOpeners = [...openers, ...altOpeners];
  const closers = TRUST_CLOSERS[input.tone] ?? TRUST_CLOSERS.warm;
  const userDetail = cleanUserDetail(input.hint, input.draftDescription);
  const titleRef = subject || pickedTitles[0] || input.draftName || bank.standaloneTitles[0];

  const rawDescriptions: string[] = [];

  for (let i = 0; i < Math.max(8, allOpeners.length); i++) {
    const opener = allOpeners[i % allOpeners.length];
    const purpose = bank.purposes[(i + Math.floor(i / 2)) % bank.purposes.length];
    const goalLine = buildGoalSentence(
      input.goalLabel,
      input.shareLabel,
      input.frequency,
      input.endDate,
      i + Math.floor(i / 3)
    );
    const closer = closers[(i + Math.floor(i / 2)) % closers.length];

    if (i % 3 === 0) {
      // Style A: Warm narrative + organizer detail + goal + trust closer
      rawDescriptions.push(
        [opener, userDetail, goalLine, closer].filter(Boolean).join(" ")
      );
    } else if (i % 3 === 1) {
      // Style B: Named pool welcome + clear purpose + goal + trust closer
      const welcome = subject
        ? `Welcome to the ${titleRef} pool — created for ${purpose}.`
        : i < 4
          ? `We are pooling funds together for ${purpose}.`
          : `Join our group pool dedicated to ${purpose}.`;
      rawDescriptions.push(
        [welcome, userDetail, goalLine, closer].filter(Boolean).join(" ")
      );
    } else {
      // Style C: Concise 2-paragraph layout with clean line break for readability
      const topLine = userDetail ? `${opener} ${userDetail}` : `${opener} This pool is dedicated to ${purpose}.`;
      rawDescriptions.push(`${topLine}\n\n${goalLine} ${closer}`);
    }
  }

  const sanitizedDescriptions = rawDescriptions
    .map((d) => sanitizeDescription(d))
    .filter((d): d is string => Boolean(d));

  const pickedDescriptions =
    input.target === "title"
      ? []
      : pickUniqueUnseen(sanitizedDescriptions, input.excludeDescriptions, 3);

  return {
    titles: pickedTitles,
    descriptions: pickedDescriptions,
  };
}
