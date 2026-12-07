import type { ISODate, JobType, Settings, Technician } from './types';
import { withPosition } from './geo';

// Standardtider är startvärden från branschens tumregler (se RESEARCH.md).
// De ska kalibreras mot verkliga tider: appen visar snittet för avslutade jobb per typ.

export const SKILLS: { id: string; label: string }[] = [
  { id: 'el', label: 'Elbehörighet' },
  { id: 'sol', label: 'Solceller' },
  { id: 'tak', label: 'Takarbete/fallskydd' },
  { id: 'batteri', label: 'Batteri' },
  { id: 'laddbox', label: 'Laddbox' },
  { id: 'vp', label: 'Värmepump' },
];

export const skillLabel = (id: string) => SKILLS.find((s) => s.id === id)?.label ?? id;

/** Behörigheter som gäller ett visst datum. En behörighet med passerat slutdatum räknas inte. */
export function validSkills(tech: Technician, date: ISODate): string[] {
  return tech.skills.filter((s) => !tech.skillExpiry?.[s] || tech.skillExpiry[s] >= date);
}

export const DEFAULT_JOB_TYPES: JobType[] = [
  {
    id: 'besok',
    name: 'Platsbesök',
    short: 'Besök',
    icon: '📋',
    color: '#2e6f8e',
    skills: [],
    crew: 1,
    description: 'Besiktning och mätning före offert eller installation.',
    tasks: [
      { id: 'besikt', label: 'Besiktning av tak och elcentral', minutes: 40 },
      { id: 'mat', label: 'Mätning och foto', minutes: 20 },
    ],
    checklist: [
      'Foto på tak, central och mätarskåp',
      'Säkringsstorlek noterad',
      'Placering av växelriktare bestämd',
    ],
  },
  {
    id: 'sol',
    name: 'Solcellsinstallation',
    short: 'Solceller',
    icon: '☀️',
    color: '#c98a00',
    skills: ['sol', 'tak', 'el'],
    crew: 2,
    description: 'Två montörer. Cirka en dag för en villa på 16 paneler.',
    tasks: [
      { id: 'etabl', label: 'Etablering, ställning och fallskydd', minutes: 60 },
      { id: 'fasten', label: 'Takfästen och skenor', minutes: 0, unit: 'panel', perUnit: 4, defaultQty: 16 },
      { id: 'panel', label: 'Montering av paneler', minutes: 0, unit: 'panel', perUnit: 6, defaultQty: 16 },
      { id: 'dc', label: 'Kabeldragning DC', minutes: 45 },
      { id: 'vxl', label: 'Montering av växelriktare', minutes: 60 },
      { id: 'ac', label: 'AC-anslutning i elcentral', minutes: 45 },
      { id: 'drift', label: 'Driftsättning och egenkontroll', minutes: 45 },
      { id: 'kund', label: 'Städning och genomgång med kund', minutes: 30 },
    ],
    checklist: [
      'Infästningar kontrollerade',
      'Genomföringar tätade',
      'Säkerhetsbrytare skyltad',
      'Isolationsprovning DC utförd',
      'Brandcellsgränser respekterade',
      'Foto före och efter',
      'Färdiganmälan till nätägaren',
      'Kunden har fått genomgång',
    ],
  },
  {
    id: 'batteri',
    name: 'Batteriinstallation',
    short: 'Batteri',
    icon: '🔋',
    color: '#3a8f5c',
    skills: ['batteri', 'el'],
    crew: 1,
    description: 'Cirka 4 timmar.',
    tasks: [
      { id: 'mont', label: 'Montering av batteri och fäste', minutes: 60 },
      { id: 'kabel', label: 'Kabeldragning', minutes: 60 },
      { id: 'ink', label: 'Inkoppling mot växelriktare', minutes: 60 },
      { id: 'konf', label: 'Konfiguration och app', minutes: 30 },
      { id: 'kontroll', label: 'Egenkontroll och genomgång', minutes: 30 },
    ],
    checklist: [
      'Placering enligt tillverkarens krav',
      'Ventilation och avstånd kontrollerade',
      'Isolationsprovning utförd',
      'Skyltning uppsatt',
      'Foto före och efter',
      'Kunden har fått genomgång',
    ],
  },
  {
    id: 'laddbox',
    name: 'Laddbox',
    short: 'Laddbox',
    icon: '🔌',
    color: '#6b4fa3',
    skills: ['laddbox', 'el'],
    crew: 1,
    description: 'Cirka 2,5 timmar med 20 meter kabel.',
    tasks: [
      { id: 'mont', label: 'Montering av laddbox', minutes: 30 },
      { id: 'kabel', label: 'Kabeldragning', minutes: 0, unit: 'meter', perUnit: 1.5, defaultQty: 20 },
      { id: 'central', label: 'Inkoppling i central och jordfelsbrytare', minutes: 45 },
      { id: 'last', label: 'Lastbalansering och konfiguration', minutes: 20 },
      { id: 'test', label: 'Test och genomgång', minutes: 25 },
    ],
    checklist: [
      'Jordfelsskydd kontrollerat',
      'Kontinuitet skyddsledare',
      'Lastbalansering testad',
      'Foto före och efter',
      'Kunden har fått genomgång',
    ],
  },
  {
    id: 'service',
    name: 'Service och felsökning',
    short: 'Service',
    icon: '🔧',
    color: '#b5462f',
    skills: ['el'],
    crew: 1,
    description: '1 till 2 timmar.',
    tasks: [
      { id: 'fel', label: 'Felsökning', minutes: 60 },
      { id: 'atg', label: 'Åtgärd och test', minutes: 30 },
    ],
    checklist: ['Felorsak dokumenterad', 'Åtgärd testad', 'Foto'],
  },
  {
    id: 'vp',
    name: 'Värmepump',
    short: 'Värmepump',
    icon: '🌡️',
    color: '#1f7a8c',
    skills: ['vp', 'el'],
    crew: 2,
    description: 'Luft/vatten. Cirka 5 timmar för två montörer.',
    tasks: [
      { id: 'ute', label: 'Uppställning utedel', minutes: 45 },
      { id: 'ror', label: 'Rördragning', minutes: 75 },
      { id: 'inne', label: 'Innedel och beredare', minutes: 75 },
      { id: 'el', label: 'Elanslutning', minutes: 45 },
      { id: 'drift', label: 'Påfyllning och driftsättning', minutes: 45 },
      { id: 'kund', label: 'Genomgång med kund', minutes: 15 },
    ],
    checklist: [
      'Elanslutning kontrollerad',
      'Driftsättningsprotokoll ifyllt',
      'Foto före och efter',
      'Kunden har fått genomgång',
    ],
  },
  {
    id: 'central',
    name: 'Byte av elcentral',
    short: 'Elcentral',
    icon: '⚡',
    color: '#8a5a00',
    skills: ['el'],
    crew: 1,
    description: 'Cirka 4 timmar med 10 grupper.',
    tasks: [
      { id: 'forb', label: 'Förberedelse och avstängning', minutes: 30 },
      { id: 'dem', label: 'Demontering', minutes: 45 },
      { id: 'mont', label: 'Montering av ny central', minutes: 90 },
      { id: 'grupp', label: 'Omkoppling av grupper', minutes: 0, unit: 'grupp', perUnit: 6, defaultQty: 10 },
      { id: 'prov', label: 'Provning och dokumentation', minutes: 15 },
    ],
    checklist: [
      'Isolationsprovning utförd',
      'Kontinuitet skyddsledare',
      'Utlösningstid jordfelsbrytare',
      'Gruppförteckning uppdaterad',
      'Foto före och efter',
    ],
  },
  {
    id: 'ovrigt',
    name: 'Övrigt',
    short: 'Övrigt',
    icon: '🧰',
    color: '#555f66',
    skills: [],
    crew: 1,
    description: 'Ange tiden själv.',
    tasks: [{ id: 'arbete', label: 'Arbete', minutes: 120 }],
    checklist: ['Foto efter'],
  },
];

export const DEFAULT_SETTINGS: Settings = {
  companyName: 'Solkraft Installation AB',
  speedCity: 35,
  speedRoad: 75,
  roadFactor: 1.3,
  trafficFactor: 1.0,
  stopBufferMin: 5,
  localMin: 10,
  unknownTravelMin: 30,
  lunchStart: 11 * 60 + 30,
  lunchMin: 30,
  overtimeMin: 0,
  horizonDays: 21,
  freezeDays: 1,
  autoPlan: true,
  supportAccess: 'vid-arende',
};

/** Teknikerfärger. 20 stycken som går att skilja åt, så att en stor firma inte får dubbletter. */
export const TECH_COLORS = [
  '#e3120b',
  '#2e6f8e',
  '#3a8f5c',
  '#c98a00',
  '#6b4fa3',
  '#b5462f',
  '#1f7a8c',
  '#555f66',
  '#d0507a',
  '#4a6fd1',
  '#7a8f2a',
  '#a35d00',
  '#8e44ad',
  '#16857a',
  '#c0392b',
  '#2c3e8f',
  '#9c6b30',
  '#5a8f3e',
  '#b03a6a',
  '#3d6b80',
];

export function defaultTechs(): Technician[] {
  const base = { workStart: 7 * 60, workEnd: 16 * 60, workDays: [1, 2, 3, 4, 5], absences: [], active: true };
  return [
    {
      id: 't1',
      name: 'Ahmed',
      color: TECH_COLORS[0],
      phone: '070-000 00 01',
      skills: ['el', 'sol', 'tak', 'batteri', 'laddbox'],
      home: withPosition('Ursviksvägen 2, Sundbyberg'),
      ...base,
    },
    {
      id: 't2',
      name: 'Sara',
      color: TECH_COLORS[1],
      phone: '070-000 00 02',
      skills: ['el', 'batteri', 'laddbox', 'vp'],
      home: withPosition('Kansligränd 3, Huddinge'),
      ...base,
    },
    {
      id: 't3',
      name: 'Jonas',
      color: TECH_COLORS[2],
      phone: '070-000 00 03',
      skills: ['sol', 'tak', 'vp'],
      home: withPosition('Stora Marknadsvägen 9, Täby'),
      ...base,
    },
    {
      id: 't4',
      name: 'Elin',
      color: TECH_COLORS[3],
      phone: '070-000 00 04',
      skills: ['el', 'laddbox', 'sol'],
      home: withPosition('Ursviksvägen 2, Sundbyberg'),
      ...base,
      workStart: 8 * 60,
      workEnd: 17 * 60,
    },
  ];
}

/**
 * Exempelfirmans personal: 14 tekniker och elektriker. De flesta börjar dagen vid firmans lager
 * i Sundbyberg, några kör hemifrån för att de bor nära jobben i norr och söder.
 */
export function demoTechs(): Technician[] {
  const people: [string, string[], string | null, number?][] = [
    ['Ahmed', ['el', 'sol', 'tak', 'batteri', 'laddbox'], null],
    ['Sara', ['el', 'batteri', 'laddbox', 'vp'], 'Kansligränd 3, Huddinge'],
    ['Jonas', ['sol', 'tak', 'vp'], 'Stora Marknadsvägen 9, Täby'],
    ['Elin', ['el', 'laddbox', 'sol'], null, 8 * 60],
    ['Omar', ['el', 'laddbox', 'batteri'], null],
    ['Lova', ['sol', 'tak'], null],
    ['Viktor', ['sol', 'tak', 'el'], null],
    ['Amina', ['el', 'batteri', 'laddbox'], null, 6 * 60 + 30],
    ['Erik', ['vp', 'el'], null],
    ['Hanna', ['sol', 'tak'], 'Stora Marknadsvägen 9, Täby'],
    ['Mattias', ['el', 'laddbox'], null],
    ['Fatima', ['el', 'batteri', 'vp'], 'Kansligränd 3, Huddinge'],
    ['Johan', ['sol', 'tak', 'batteri'], null, 8 * 60],
    ['Nora', ['el', 'laddbox', 'batteri'], null],
  ];
  return people.map(([name, skills, home, start = 7 * 60], i) => ({
    id: `t${i + 1}`,
    name,
    color: TECH_COLORS[i % TECH_COLORS.length],
    phone: `070-000 00 ${String(i + 1).padStart(2, '0')}`,
    skills,
    home: withPosition(home ?? 'Ursviksvägen 2, Sundbyberg'),
    fromBase: !home,
    workStart: start,
    workEnd: start + 9 * 60,
    workDays: [1, 2, 3, 4, 5],
    absences: [],
    active: true,
  }));
}
