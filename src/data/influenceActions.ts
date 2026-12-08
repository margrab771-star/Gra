import type { InfluenceAction } from '../engine/types';

export const INFLUENCE_ACTIONS: InfluenceAction[] = [
  // ─── Filar Finansowy ───────────────────────────────────────────────────────
  {
    id: 'bribery',
    name: 'Łapówka Urzędnicza',
    pillar: 'financial',
    description:
      'Dyskretne wsparcie dla urzędników nadzoru budowlanego i skarbowego. Natychmiast buduje wpływy finansowe i tymczasowo chroni przed karami środowiskowymi.',
    cost: 145_000,
    cooldownTicks: 18,
    requiredScore: 0,
    estimatedEffect: '+10 wpływów fin., 8 tur tarczy przed karami i kontrolami',
  },
  {
    id: 'lobbying',
    name: 'Lobbing Podatkowo-Składkowy',
    pillar: 'financial',
    description:
      'Finansowanie think-tanków i grup lobbingowych w celu uzyskania ulg w podatku CIT dla Twojej grupy kapitałowej.',
    cost: 380_000,
    cooldownTicks: 30,
    requiredScore: 25,
    estimatedEffect: '-25% podatku CIT dla Twojej firmy przez 14 tur, +12 wpływów fin.',
  },
  {
    id: 'buy_law',
    name: 'Kupno Ustawy Rynkowej',
    pillar: 'financial',
    description:
      'Przeforsuj ustawę deregulacyjną obniżającą ogólnokrajowe narzuty i podatek CIT oraz wzmacniającą Twoją pozycję monopolistyczną.',
    cost: 1_450_000,
    cooldownTicks: 65,
    requiredScore: 75,
    estimatedEffect: 'Obniża CIT w państwie o 1 p.p. (limit min. 13%), +20 wpływów fin.',
  },
  {
    id: 'forced_buyout',
    name: 'Ustawa o Przymusowym Wykupie',
    pillar: 'financial',
    description:
      'Przy miażdżącej przewadze kapitałowej (Etap 4+) zmuś konkurenta do sprzedaży strategicznej działki. Wymaga 16 mln zł opłaty bazowej oraz 235% wartości rynkowej aktywa (działka + budynek + poziom + techy)!',
    cost: 16_000_000,
    cooldownTicks: 110,
    requiredScore: 180,
    requiresTargetPlayer: true,
    requiresTargetPlot: true,
    estimatedEffect: 'Przejmuje wskazaną działkę i obiekt rywala za ustawową premię 235% (chroni Kontrwywiad / Kancelaria)',
  },

  // ─── Filar Militarny ("Abordaż" i Siła) ────────────────────────────────────
  {
    id: 'espionage',
    name: 'Szpiegostwo Przemysłowe',
    pillar: 'military',
    description:
      'Wykradnij księgi finansowe, rezerwy gotówki, plany inwestycyjne rywala oraz raporty o tajnych programach nuklearnych.',
    cost: 240_000,
    cooldownTicks: 24,
    requiredScore: 20,
    requiresTargetPlayer: true,
    estimatedEffect: 'Ujawnia pełne finanse i tajne projekty wroga na 20 tur i +10 pkt badań',
  },
  {
    id: 'sabotage',
    name: 'Sabotaż Infrastruktury',
    pillar: 'military',
    description:
      'Uderz w kluczowy zakład konkurenta (np. elektrownię lub hutę), uszkadzając maszyny i przerywając łańcuch dostaw.',
    cost: 520_000,
    cooldownTicks: 36,
    requiredScore: 45,
    requiresTargetPlayer: true,
    requiresTargetBuilding: true,
    estimatedEffect: 'Uszkadza obiekt wroga (-40% stanu) i wstrzymuje produkcję na 6 tur',
  },
  {
    id: 'corporate_raid',
    name: 'Abordaż Korporacyjny',
    pillar: 'military',
    description:
      'Siłowe przejęcie obiektu lub aktywa konkurenta za pomocą prywatnych jednostek taktycznych i nakazów przejęcia.',
    cost: 3_200_000,
    cooldownTicks: 70,
    requiredScore: 95,
    requiredTech: 'mil_boarding',
    requiresTargetPlayer: true,
    requiresTargetBuilding: true,
    estimatedEffect: 'Przejmuje wybrany budynek i działkę przeciwnika (koszt zależny od wartości zakładu)!',
  },
  {
    id: 'coup_attempt',
    name: 'Zamach Stanu',
    pillar: 'military',
    description:
      'Skrajna operacja korporacyjno-militarna: obalenie rządu i narzucenie dyktatu gospodarczego Twojego konglomeratu.',
    cost: 9_500_000,
    cooldownTicks: 140,
    requiredScore: 150,
    requiredTech: 'mil_coup',
    estimatedEffect: 'Przejmuje władzę, obniża CIT (limit min. 12%) i konfiskuje do 2 aktywów rywali',
  },

  // ─── Filar Ukryty / Społeczny (Wyborcy, Kościół, Media) ────────────────────
  {
    id: 'church_donation',
    name: 'Sojusz i Dotacja Kościelna',
    pillar: 'social',
    description:
      'Hojne wsparcie dla duchowieństwa i fundacji społecznych buduje zaufanie konserwatywnych wyborców oraz chroni przed bojkotami.',
    cost: 175_000,
    cooldownTicks: 18,
    requiredScore: 0,
    estimatedEffect: '+16 poparcia Kościoła, +12 wpływów społ., +6 nastrojów wyborców',
  },
  {
    id: 'media_campaign',
    name: 'Kampania Medialna i PR',
    pillar: 'social',
    description:
      'Steruj przekazem w prasie i telewizji, kreując wizerunek narodowego czempiona i poprawiając własną reputację.',
    cost: 290_000,
    cooldownTicks: 22,
    requiredScore: 22,
    estimatedEffect: '+16 kontroli mediów, +14 wpływów społ., +8 reputacji',
  },
  {
    id: 'voter_mobilization',
    name: 'Zakulisowa Mobilizacja Wyborców',
    pillar: 'social',
    description:
      'Wykorzystaj kościół, media i związki zawodowe do przeforsowania korzystnych regulacji pracowniczych i podatkowych.',
    cost: 620_000,
    cooldownTicks: 36,
    requiredScore: 55,
    estimatedEffect: 'Zwiększa przychylność rządu (-10% ZUS) i +18 wpływów społ.',
  },
  {
    id: 'organize_boycott',
    name: 'Bojkot Konsumencki Rywala',
    pillar: 'social',
    description:
      'Ukryta kampania medialno-społeczna wywołuje bojkot produktów i nieruchomości wybranego rywala.',
    cost: 680_000,
    cooldownTicks: 36,
    requiredScore: 50,
    requiresTargetPlayer: true,
    estimatedEffect: 'Obniża przychody obiektów rywala o 25% na 10 tur!',
  },
];
