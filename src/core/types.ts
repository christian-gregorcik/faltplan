// Domänmodell för Fältplan. Allt som ska sparas i Supabase finns här.

export type ID = string;
/** Datum som 'YYYY-MM-DD' i lokal tid (Europe/Stockholm). */
export type ISODate = string;
/** Minuter sedan midnatt, eller en längd i minuter. */
export type Minutes = number;

/** Ett av firmans kontor eller lager. */
export interface Office {
  id: ID;
  address: Address;
}

export interface LatLng {
  lat: number;
  lng: number;
}

/** Hur säker positionen är. 'ort' och 'postnummer' är ungefärliga. */
export type Precision = 'exakt' | 'gata' | 'ort' | 'postnummer' | 'saknas';

export interface Address {
  text: string;
  pos?: LatLng;
  precision?: Precision;
  /** Orten eller området som positionen kommer från. */
  place?: string;
}

export interface Technician {
  id: ID;
  name: string;
  color: string;
  phone?: string;
  skills: string[];
  /** Sista giltighetsdag per behörighet, för behörigheter som går ut (t.ex. certifikat). */
  skillExpiry?: Record<string, ISODate>;
  /** Var dagen börjar och slutar när teknikern inte utgår från firmans utgångspunkt (oftast hemma). */
  home: Address;
  /** Börjar och slutar dagen vid ett av firmans kontor i stället för hemma. */
  fromBase?: boolean;
  /** Vilket kontor, när firman har flera (Settings.offices). Saknas det gäller huvudkontoret (Settings.base). */
  officeId?: ID;
  workStart: Minutes;
  workEnd: Minutes;
  /** 1 = måndag ... 7 = söndag */
  workDays: number[];
  /** Datum då teknikern är borta (semester, sjuk, utbildning). */
  absences: ISODate[];
  active: boolean;
}

export interface TaskTemplate {
  id: string;
  label: string;
  /** Fast tid för momentet. */
  minutes: Minutes;
  /** Om momentet räknas per enhet: enhetens namn, t.ex. 'panel'. */
  unit?: string;
  /** Minuter per enhet. */
  perUnit?: number;
  defaultQty?: number;
}

export interface JobType {
  id: string;
  name: string;
  short: string;
  icon: string;
  color: string;
  /** Behörigheter som krävs. Vid två tekniker räcker det att paret tillsammans har dem. */
  skills: string[];
  crew: 1 | 2;
  tasks: TaskTemplate[];
  /** Egenkontroll som teknikern bockar av på plats. */
  checklist: string[];
  description?: string;
  /** När standardtiderna senast justerades efter verklig tid. Jämförelsen räknar bara jobb efter det. */
  calibratedAt?: string;
}

export interface JobTask {
  id: string;
  label: string;
  minutes: Minutes;
  unit?: string;
  perUnit?: number;
  qty: number;
  done?: boolean;
}

export type JobStatus = 'ny' | 'planerad' | 'pagar' | 'klar' | 'avbokad';
/** 1 = akut, 2 = normal, 3 = kan vänta */
export type Priority = 1 | 2 | 3;

/** Ett besök: en dag, en eller två tekniker. Flerdagarsjobb har flera besök. */
export interface Visit {
  techIds: ID[];
  date: ISODate;
  start: Minutes;
  end: Minutes;
  /** Arbetstid på plats utan lunch. */
  dur?: Minutes;
  travelBefore: Minutes;
  kmBefore: number;
  part: number;
  parts: number;
}

export interface Assignment {
  visits: Visit[];
  /** Planerat efter sista datum. */
  late?: boolean;
  plannedAt: string;
}

export interface Job {
  id: ID;
  ref: string;
  typeId: string;
  title?: string;
  customer: { name: string; phone?: string; email?: string };
  address: Address;
  tasks: JobTask[];
  /** Egen tidsuppskattning som ersätter den beräknade. */
  manualMinutes?: Minutes;
  crew: 1 | 2;
  priority: Priority;
  /** Tidigast detta datum, t.ex. när material kommer. */
  earliest?: ISODate;
  /** Senast detta datum. */
  deadline?: ISODate;
  /** Kunden vill att vi kommer inom detta fönster (starttid). */
  window?: { from: Minutes; to: Minutes };
  partner?: string;
  notes?: string;
  status: JobStatus;
  /** Låst = planeraren flyttar inte jobbet. */
  locked?: boolean;
  /** Manuellt satt tid och tekniker. Sätts när någon flyttar ett jobb för hand. */
  pin?: { techIds: ID[]; date: ISODate; start: Minutes };
  preferredTechId?: ID;
  assignment?: Assignment;
  unplannedReason?: string;
  checklist: Record<string, boolean>;
  log: { at: string; text: string }[];
  /** Nedskalade foton (JPEG data-URL). I Supabase-läget ligger de i Storage. */
  photos?: { id: string; at: string; url: string }[];
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
}

export interface Settings {
  companyName: string;
  /** km/h för de första 10 km (tätort). */
  speedCity: number;
  /** km/h för resten (landsväg). */
  speedRoad: number;
  /** Fågelvägen gånger detta = väg. Används bara när vägnätsdata saknas. */
  roadFactor: number;
  /** Körtiden från vägnätet gånger detta. 1 = fritt flöde, 1,2 = rusningstrafik. */
  trafficFactor: number;
  /** Minuter för parkering, lastning och att hitta rätt, per stopp. */
  stopBufferMin: Minutes;
  /** Minsta körtid mellan två adresser på samma ort. */
  localMin: Minutes;
  /** Körtid när en adress saknar position. */
  unknownTravelMin: Minutes;
  lunchStart: Minutes;
  lunchMin: Minutes;
  /** Tillåten övertid per dag. */
  overtimeMin: Minutes;
  /** Hur många kalenderdagar framåt planeraren tittar. */
  horizonDays: number;
  /** Så många dagar från idag rör planeraren inte (kunderna har fått tider). */
  freezeDays: number;
  /** Planera automatiskt när ett nytt jobb läggs in. */
  autoPlan: boolean;
  /** Firmans huvudkontor eller lager. Tekniker med `fromBase` och utan `officeId` börjar och slutar här. */
  base?: Address;
  /** Fler kontor, t.ex. i Eskilstuna och Södertälje. Varje tekniker kan höra till ett av dem. */
  offices?: Office[];
  /** När leverantörens support får se och rätta firmans planering. */
  supportAccess: 'av' | 'vid-arende' | 'alltid';
  /**
   * Vad firman köper. `program`: firman planerar själv i appen. `planering`: leverantörens planerare
   * lägger schemat åt firman, och då har de alltid tillgång.
   */
  service?: 'program' | 'planering';
  /** Den supporten ringer om något är fel hos firman. */
  contactName?: string;
  contactPhone?: string;
}

export interface AppState {
  version: 1;
  settings: Settings;
  techs: Technician[];
  jobTypes: JobType[];
  jobs: Job[];
  partners: string[];
  seq: number;
}
