export interface GuideChapterSection {
  heading: string;
  points: string[];
}

export interface GuideChapter {
  id: string;
  icon: string;
  title: string;
  subtitle: string;
  sections: GuideChapterSection[];
  tip: string;
}

export const GUIDE_CHAPTERS_PL: GuideChapter[] = [
  {
    id: 'first_10_min',
    icon: '🚀',
    title: '1. Pierwsze 10 Minut (Plan Startowy Krok po Kroku)',
    subtitle: 'Sprawdzona checklista otwarcia dla początkujących — od pustej mapy do stabilnego zysku.',
    sections: [
      {
        heading: 'Krok 1–3: Grunty, pierwszy odwiert i własne surowce',
        points: [
          '1. Kliknij 2–3 tanie działki położone blisko centrum miasta (unikniesz od razu wysokiego kosztu długiej budowy dróg — drogi są płatne i budujesz je samodzielnie!) i kup je na start.',
          '2. Wykonaj pierwsze 🔎 Badania Geologiczne na działkach górskich, leśnych lub pustynnych — szukaj Węgla, Żelaza albo Miedzi. Jeśli trafisz złoże o przyzwoitej zawartości, postaw od razu pierwszą Kopalnię.',
          '3. Jeżeli po 2–3 odwiertach nie ma jeszcze bogatej kopalni, zbuduj tani obiekt usługowy lub detaliczny blisko centrum, żeby od pierwszego cyklu płynęła żywa gotówka.',
        ],
      },
      {
        heading: 'Krok 4–6: Droga, prąd na styk i ochrona przed bankructwem',
        points: [
          '4. Wybierz narzędzie 🛣️ Rysuj Drogę (R) i przeciągnij linię łączącą Twoją kopalnię z przyszłą Hutą Stali lub miastem — pamiętaj, że drogi i kopalnie bez dostępu do sieci tracą wydajność i blokują transport!',
          '5. Sprawdź kapsułkę mediów ⚡ 💧 🚰 🗑️ u góry ekranu: dostawiaj Elektrownię lub Stację Wody dopiero wtedy, gdy bilans spada w pobliże 0 (zapas 10–15% w zupełności wystarczy).',
          '6. Zostawiaj minimum 350–500 tys. zł bufora gotówki na wypłaty załóg (HR) oraz ewentualny zakup paliwa — wydanie ostatniej złotówki na 10. sekundzie to najczęstsza przyczyna wezwania komornika.',
        ],
      },
    ],
    tip: 'W pierwszej kopalni kliknij przycisk „📦 Magazynuj zapasy” (100% na własny użytek), gdy planujesz postawić Hutę Stali, aby surowce zasilały Twój magazyn centralny.',
  },
  {
    id: 'geo',
    icon: '🪨',
    title: '2. Badania Geologiczne i Dobór Działek',
    subtitle: 'Wszystkie złoża podziemne na starcie są w 100% ukryte pod mapą.',
    sections: [
      {
        heading: 'Odkrywanie ukrytych złóż i Georadar 3×3',
        points: [
          'Zanim postawisz Kopalnię Węgla, Żelaza, Miedzi, Złota, Ropy, Uranu, Litu lub Diamentów, musisz przebadać działkę (ikona 🔎 Badanie Geologiczne).',
          'Po zbadaniu technologii „Geofizyka Złożowa i Georadar” odblokujesz narzędzie Obszar (Shift), które skanuje naraz cały kwadrat 3×3 działek znacznie taniej i szybciej.',
          'W trybie Koalicji włącz współdzielenie map geologicznych — odkryte złoża sojuszników natychmiast pojawią się także na Twoim widoku.',
        ],
      },
      {
        heading: 'Specyfika terenów i wykup działek',
        points: [
          'Góry skrywają głównie węgiel, żelazo, miedź, złoto, uran, metale rzadkie oraz rzadkie diamenty; pustynie ropę, miedź i lit; lasy oraz równiny również mogą kryć bogate żyły.',
          'Zakłady gospodarki odpadami (Oczyszczalnie, Spalarnie, Sortownie Recyklingu) stawiaj na działkach leśnych lub peryferyjnych, aby nie psuć poparcia w gęstym centrum.',
          'Możesz składać oferty wykupu zajętych działek innym graczom i botom AI — im bogatsze złoże i wyższa wycena rynkowa, tym wyższej kwoty zażąda właściciel.',
        ],
      },
    ],
    tip: 'Zamiast kupować losowe dziesiątki działek daleko od drogi, badaj pasma bezpośrednio sąsiadujące z Twoim głównym korytarzem drogowym.',
  },
  {
    id: 'roads',
    icon: '🛣️',
    title: '3. Logistyka, Drogi, Automatyczne Mosty i Autostrady',
    subtitle: 'Twardy wymóg połączenia drogowego oraz automatyczne mosty nad wodą.',
    sections: [
      {
        heading: 'Budowa dróg, automatyczne mosty i myto',
        points: [
          'Wybierz narzędzie 🛣️ Rysuj Drogę (R) lub 🟨 Rysuj Autostradę i przeciągnij kursorem po mapie. Nie ma osobnego przycisku mostu — przeciągnięcie drogi przez pola wodne automatycznie buduje Most Drogowy!',
          'Każda kopalnia, huta, elektrownia i fabryka musi być podpięta do sieci drogowej (dojazd do miasta lub własnego kompleksu), inaczej transport wsadu staje w miejscu.',
          'Jako właściciel drogi ustalasz stawki myta (Darmowe → Zaporowe), blokujesz wybranych rywali lub zamykasz przejazd. Sojusznicy z tej samej Koalicji przejeżdżają przez autostrady ZA DARMO (0% myta).',
        ],
      },
      {
        heading: 'Porty Towarowe i Lotniska Cargo',
        points: [
          'Gdy rywale zagrodzą przesmyk lądowy zaporowym mytem albo embargiem, wybuduj Port Towarowy na wybrzeżu lub Lotnisko Cargo — lotnictwo omija wszelkie blokady drogowe.',
          'Widok nakładek (Mapa cieplna „Drogi i Myto” oraz włączone linie dostaw) od razu ujawnia wąskie gardła i niepodłączone budynki.',
        ],
      },
    ],
    tip: 'Płatna autostrada w wąskim przesmyku między miastami lub w poprzek rzeki (z automatycznym mostem) potrafi utrzymywać koszty stałe połowy korporacji.',
  },
  {
    id: 'utilities',
    icon: '⚡',
    title: '4. Media: Prąd, Woda, Ścieki i Odpady (Dlaczego nie zarabiają?)',
    subtitle: 'Infrastruktura mediów utrzymuje Twoje fabryki — nie buduj jej na siłę dla zysku.',
    sections: [
      {
        heading: 'Dlaczego budynki mediów nie służą do zarabiania?',
        points: [
          'Elektrownie, Zakłady Wodociągowe, Oczyszczalnie Ścieków, Spalarnie i Zakłady Recyklingu nie są maszynką do zarabiania gotówki — mają niską lub ujemną rentowność własną i wysokie koszty stałe/paliwowe.',
          'Ich jedynym zadaniem jest zapewnienie stabilnego bilansu sieci dla reszty Twoich zakładów. Buduj kolejny obiekt mediów wyłącznie wtedy, gdy zapas w kapsułce ⚡ 💧 🚰 🗑️ spada w pobliże 0.',
          'Przykład: Elektrownia Węglowa i Atomowa spalają fizyczny Węgiel lub Uran z magazynu/dostaw — bez własnej kopalni lub kontraktu paliwowego produkcja MW gwałtownie spadnie.',
        ],
      },
      {
        heading: 'Nieliniowe kary deficytu, Wodociągi T2/T3 i Recykling',
        points: [
          'Kary za deficyt prądu lub wody rosną gwałtownie: przy 50% pokrycia prądu lub wody fabryki pracują ledwie na ~26% mocy, a poniżej 20% stają na 0% przy pełnych wypłatach płac HR!',
          'Rozbudowa sieci wodnej ma 3 wyraźne etapy: startowa Stacja Wody (+85 m³, 16 MW, Etap 1) → średnioetapowa Stacja Uzdatniania Wody (+380 m³, 75 MW, Etap 3, wymaga technologii „Magistrale Wodne”, Szkoły Średniej, rzeki/wybrzeża i drogi) → late-game Zakład Odsalania / Mega-Hydrostacja (+900 m³, aż 220 MW, Etap 5, wymaga „Odsalania RO” po Atomie oraz wybrzeża).',
          'Elektrownie Geotermalne są odporne na pogodę, a Zakład Recyklingu (od Poziomu/Uniwersytetu) zamienia odpady w cenną Stal, Miedź, Lit i Metale Rzadkie wprost do Twojego magazynu.',
        ],
      },
    ],
    tip: 'Klikaj kapsułkę ⚡ 💧 🚰 🗑️ w górnym pasku HUD, żeby sprawdzić dokładne zużycie MW i m³ przed postawieniem kolejnej drogiej fabryki.',
  },
  {
    id: 'inputs_b2b',
    icon: '🏭',
    title: '5. Wsad Surowców, Pasek Zapasu i Kontrakty B2B',
    subtitle: 'Jak działają fizyczne łańcuchy produkcyjne w Single i zamkniętej gospodarce MP.',
    sections: [
      {
        heading: 'Przykład działania wsadu surowców i paska zapasu',
        points: [
          'Huta Stali potrzebuje fizycznej Rudy Żelaza i Węgla, a Fabryka Półprzewodników pobiera Metale Rzadkie i Chemikalia. W panelu budynku w zakładce Finanse znajduje się sekcja „📦 Zapas Wsadów / Surowców”.',
          'Każdy wymagany surowiec ma własny pasek zapasu: zielony (≥55% pojemności bufora — pełna praca), bursztynowy (25–54%) lub czerwony (<25% — grozi przestój!).',
          'Własna kopalnia domyślnie sprzedaje wydobycie na rynek; kliknij w jej panelu przycisk „📦 Magazynuj zapasy” i połącz ją drogą, aby 100% wydobycia trafiało prosto do Twojego magazynu centralnego oraz hut (0% na rynek otwarty).',
        ],
      },
      {
        heading: 'Single Player vs Zamknięty Rynek Multiplayer i B2B',
        points: [
          'W trybie Multiplayer rynek NPC jest zamknięty: do pracy fabryk NIE dokupisz brakujących surowców od sztucznego rynku za gotówkę — musisz wydobyć je sam lub kupić od graczy w Kontraktach B2B!',
          'Panel Kontrakty B2B obsługuje umowy wieloturowe, szybkie zakupy Spot, Barter (towar za towar) oraz publiczną Tablicę Ofert, a Przetargi Rządowe wypłacają gotówkę, wpływy i poparcie za dostawy z magazynu.',
        ],
      },
    ],
    tip: 'Zbuduj Magazyn Centralny przy węźle drogowym i magazynuj nadwyżki tanich wsadów w trakcie kryzysu, aby Twoje fabryki nigdy nie spadły do czerwonego paska zapasu.',
  },
  {
    id: 'hazards',
    icon: '🚒',
    title: '6. Pożary, Ruiny, Służby Ratunkowe i Komornik',
    subtitle: 'Ochrona aktywów wysokiego ryzyka oraz wychodzenie ze spirali zadłużenia.',
    sections: [
      {
        heading: 'Służby ratunkowe, śmigłowce i Autonaprawa',
        points: [
          'Zakłady wysokiego ryzyka (elektrownie, chemia, huty, rafinerie, atom) są narażone na pożary i skażenia HAZMAT. Gdy brakuje wolnych wozów Straży Pożarnej lub Bazy HAZMAT, uszkodzenia rosną aż do 100% i zmieniają obiekt w Ruiny.',
          'Polisa ubezpieczeniowa w panelu budynku zwraca 65% kosztów szkód przy pożarach i awariach HAZMAT, natomiast napady na obiekty luksusowe (Jubiler, Bank, Kasyno, Kurort, Galeria) BEZ Posterunku Policji w zasięgu ETA ≤ 3T zamieniają budynek w Ruiny (0% ubezpieczenia, 100% kosztu odbudowy!). Globalna Autonaprawa utrzymuje kondycję obiektów automatycznie.',
          'Śmigłowce ratownicze odblokowane w Remizach, Szpitalach i Bazach HAZMAT dolatują nad zablokowanymi lub zerwanymi drogami.',
        ],
      },
      {
        heading: 'Niewypłacalność i Egzekucja Komornicza',
        points: [
          'Głęboko ujemne saldo uruchamia w górnym pasku zegar Wezwania do Zapłaty (domyślnie 12 tur; krócej na trudnych poziomach). Po wygaśnięciu czasu komornik licytuje Twoje najcenniejsze aktywa do spłaty długu lub ogłoszenia upadłości.',
          'Jak się ratować w 1 turze: sprzedaj najmniej rentowną działkę, obniż etaty HR w niepracujących zakładach, wyemituj obligacje albo spienięż zapasy z magazynu Spot.',
        ],
      },
    ],
    tip: 'Przycisk „Pipeta (Klonuj)” pozwala szybko powielać sprawdzone konfiguracje bezpiecznych zakładów wraz z ubezpieczeniem i poziomem kadr.',
  },
  {
    id: 'tech_trees',
    icon: '🌳',
    title: '7. Drzewko Prezesa, Patenty i Projekty Flagowe',
    subtitle: 'Interaktywne drzewko umiejętności (Pan & Zoom) oraz wyścig o wyłączne patenty.',
    sections: [
      {
        heading: 'Drzewko Prezesa (40 umiejętności, 5 gałęzi)',
        points: [
          'Chwytaj tło drzewka myszką lub palcem, aby przesuwać widok (Pan), i przybliżaj kółkiem lub przyciskami +/− (Zoom).',
          'Wszystkie 5 szczebli (Tier 1–5, łącznie 40 węzłów w 5 gałęziach) zapewnia potężne premie przychodów, niższe podatki i rabaty logistyczne (zbalansowane limitami cap), wymagając odpowiedniego Poziomu Korporacji, punktów Prezesa i wpływów.',
        ],
      },
      {
        heading: 'Wyłączne Patenty R&D i Projekty Flagowe (Tier 4)',
        points: [
          'Pierwszy gracz, który ukończy przełomową technologię globalną (np. Litografię EUV, Recykling czy Reaktor Fuzyjny), zdobywa Patent generujący stałe tantiemy przez 140 tur od całej gospodarki.',
          'Każdy budynek kończy swoje wewnętrzne drzewko ulepszeń elitarnym „Projektem Flagowym”, oznaczonym złotą aurą na mapie.',
        ],
      },
    ],
    tip: 'Wczesna inwestycja w Uniwersytet i Laboratorium R&D potrafi zwrócić się kilkukrotnie dzięki wyłącznym tantiemom patentowym.',
  },
  {
    id: 'diplomacy_nuke',
    icon: '☢️',
    title: '8. Koalicje, Polityka i Tajny Program Jądrowy',
    subtitle: 'Sojusze, wybory rządu, sankcje celne oraz arsenał odstraszania.',
    sections: [
      {
        heading: 'Koalicje, Pakty NAP, Embarga i Wybory',
        points: [
          'W panelu Wpływy utworzysz Koalicję, wyślesz zaproszenia, podpiszesz 80-turowy Pakt o Nieagresji (NAP) chroniący przed sabotażem/wykupem oraz nałożysz Embarga blokujące B2B i przejazd drogowy.',
          'Co kilka lat odbywają się wybory rządu (Wolnorynkowy, Ekologiczny, Interwencjonistyczny) zmieniające CIT, ZUS, dotacje OZE oraz stopy procentowe — możesz lobbować przed głosowaniem.',
        ],
      },
      {
        heading: 'Baza PMC, Silosy Rakietowe, Tarcze & Program Atomowy',
        points: [
          'Baza Wojskowa PMC wymaga min. 75% poparcia społecznego. Jej Projekt Flagowy odblokowuje taktyczne uderzenie rakietowe 3×3 zamieniające wrogie kwartały w ruiny.',
          'Kontrola Kopalni Uranu, Wzbogacania Uranu, Uniwersytetu, R&D i Bazy PMC odblokowuje Tajny Program Jądrowy: budowę głowicy może wykryć wywiad rywali, a detonacja 5×5 niszczy budynki i skaża teren na 180 tur!',
          'Silos Rakietowy (maks. 2/gracza; w Wojnie Rakietowej od 1. Poziomu Korporacji) odpala surowcowe salwy EMP (3×3 — paraliż + blackout) i Balistyczne (3×3 ruiny + skażenie + Sankcje Międzynarodowe od 2. strzału). Tarcza Antyrakietowa chroni krąg 5,2 pola (82% EMP / 65% Balistyczna, tarcze się sumują!).',
        ],
      },
    ],
    tip: 'Zanim wybudujesz Bazę PMC lub zaryzykujesz niepopularne spalarnie, postaw Szpital, Parki i kampanię medialną, aby utrzymać ≥75% poparcia wyborców.',
  },
  {
    id: 'finance_monopol',
    icon: '🏦',
    title: '9. Bankowość, Giełda, Cykle i Globalny Monopol Meter',
    subtitle: 'Jak działa nowy Monopol Meter i kiedy korzystać z hossy, krachu oraz giełdy akcji.',
    sections: [
      {
        heading: 'Jak działa globalny Monopol Meter (Wskaźnik Dominacji)?',
        points: [
          'Monopol Meter mierzy Twoją realną wagę w CAŁEJ gospodarce mapy — nigdy nie pozwala wygrać przez posiadanie jednej małej niszy lub samej energetyki!',
          'Wskaźnik łączy: globalny udział w sektorach surowców i produktów (30%), udział w łącznej wartości produkcji wszystkich graczy na mapie (28%), udział w majątku netto i przychodach (30%) oraz premie za szerokość branż (do +10%), wpływy (do +5%) i tajne cele (+6%).',
          'Twardy bezpiecznik: sama produkcja prądu nie przekroczy 48% Dominacji, a pojedynczy sektor bez energetyki ma limit 58%. Do zwycięstwa potrzebujesz kilku silnych filarów (np. wydobycie + przemysł ciężki + high-tech/finanse).',
        ],
      },
      {
        heading: 'Cykle giełdowe (Hossa → Bańka → Krach) i Kredyty',
        points: [
          'Kliknij pasek notowań u góry lub „Pełny Rynek i Indeksy”, aby obserwować 5 indeksów sektorowych i przypinać ulubione surowce ★. Pęknięcie bańki zbija ceny nawet o 45–55%!',
          'W Multiplayerze obowiązuje twardy limit max. 3 aktywnych kredytów (spłać stary w całości, zanim zaciągniesz kolejny). Podczas krachu tanio skupuj akcje rywali i działki pod odbicie koniunktury.',
        ],
      },
    ],
    tip: 'Zajrzyj do zakładki Finanse → Analiza Monopolu: zobaczysz dokładny podział udziałów w każdym sektorze i pozycję rywali względem progu wygranej.',
  },
  {
    id: 'modes_victory',
    icon: '🎮',
    title: '10. Tryby Gry, Scenariusze i Warunki Zwycięstwa',
    subtitle: 'Od szybkich wyścigów PvP w chmurze po długie kampanie i scenariusze fabularne.',
    sections: [
      {
        heading: 'Tryby rozgrywki SP i Online Multiplayer',
        points: [
          'Wyzwanie 1h (SP) / Przyspieszony MP (~1h): dynamiczny mecz na czas — wygrywa lider po zakończeniu odliczania lub ten, kto pierwszy osiągnie warunek zwycięstwa.',
          'Tryb Wolny / Endless (SP) oraz Kampania Długa (MP): niespieszna budowa imperium bez limitu zegara.',
          'Wyzwanie Tygodnia: oficjalna mapa ze stałym seedem, zakazanymi typami obiektów i rankingiem rekordów tygodniowych.',
          'Multiplayer Online działa w dwóch warstwach: bezpośrednie PeerJS P2P WebRTC (z automatycznym TURN/TURNS:443) oraz stabilny Serwer Chmurowy (Supabase Realtime WebSocket), który bezproblemowo łączy graczy na hotspotach 4G/5G i w sieciach CGNAT.',
        ],
      },
      {
        heading: 'Warunki Zwycięstwa i Scenariusze',
        points: [
          '👑 Dominacja Solowa (próg 65–95%, domyślnie 75%): samodzielne osiągnięcie wybranego globalnego progu Monopol Metera.',
          '🤝 Dominacja Koalicji: wspólny wynik sojuszu (łączna dominacja, majątek i co najmniej 6 obiektów) przynosi zwycięstwo całej koalicji.',
          '💰 Wyścig po Miliard (Wyścig Kapitałowy): wybierasz cel wyceny netto — 100 mln, 250 mln, 500 mln lub 1 mld zł. Kto pierwszy osiągnie lub przekroczy cel (gotówka + aktywa + zapasy + akcje), wygrywa natychmiast!',
          '🏆 Liga 1h Hardcore (Autarkia 1×): oficjalny tryb rankingowy SP — poziom Trudny, 0 botów, prędkość sztywno 1× (pauza tylko do podglądu), 100% autarkia (zero zakupów z rynku globalnego), identyczny cotygodniowy seed mapy (LIGA-RRRR-WXX) i Ironman (brak wczytywania starszych zapisów). Licznik 60:00 wysyła wynik Wyceny Netto do światowego rankingu Ligi 1h!',
          'Scenariusze (wszystkie 6 darmowe od 1. minuty!): Upadek Giganta (bitwa o 4 unikatowe Mega-Struktury Giganta na aukcjach Syndykatu od 22. tury), Zielona Transformacja (podatek CO₂ i zakaz spalarni od 40. tury), Zimna Wojna Korporacji (bloki NORD vs SUD, tańszy wywiad, min. 2 boty AI), Gorączka Złota i Diamentów (gęste żyły i -45% geologii) oraz Wojna Rakietowa (ekskluzywny Online PvP bez botów AI — Silosy, Tarcze Antyrakietowe i Sankcje).',
        ],
      },
    ],
    tip: 'W trybie Wyścigu po Miliard tempo wygranej nagradza czysty przyrost majątku i zyskowne fabryki — na górnym pasku HUD widzisz dokładny pasek postępu w %!',
  },
  {
    id: 'events_disasters',
    icon: '🌪️',
    title: '11. Wydarzenia Losowe, Kryzysy, Bańki i Katastrofy',
    subtitle: 'Jak czytać prognozy w „Głosie Kapitału” i przetrwać zawirowania gospodarcze.',
    sections: [
      {
        heading: 'Prognozy rynkowe, kryzysy, deregulacje i strajki',
        points: [
          'Gazeta „Głos Kapitału & Prognozy Rynkowe” publikuje prognozy na kilka tur przed uderzeniem wydarzenia — obserwuj czerwoną kropkę powiadomień!',
          'Kryzys Naftowy / Susza Hydrologiczna: magazynuj ropę, paliwo i wodę zaraz po prognozie, podpisz stałe kontrakty B2B i badaj Obiegi Zamknięte oraz OZE odporne na suszę.',
          'Fala Strajków Związkowych i Podwyżka Składek HR: unikaj przeludnienia tanich etatów; zamiast tego szkol kadrę na kursach i uruchamiaj moduły Automatyzacji w budynkach.',
          'Pakiet Deregulacji Gospodarczej, Boom Cyfrowy i Przetargi Rządowe: wykorzystuj okresy deregulacji na agresywną rozbudowę, a Przetargi realizuj bezpośrednio z magazynu po premię gotówki i wpływów.',
        ],
      },
      {
        heading: 'Opcjonalne Katastrofy Naturalne (domyślnie wyłączone)',
        points: [
          'W nowej grze (SP i Lobby MP) katastrofy naturalne (Trzęsienie Ziemi, Powódź Rzeczna, Niszczycielskie Tornado, Fala Upałów, Burza Magnetyczna) są domyślnie WYŁĄCZONE.',
          'Jeśli włączysz je ręcznie w ustawieniach (lub z mutatorem Ekstremalny Klimat), utrzymuj aktywną Autonaprawę, polisy ubezpieczeniowe (65% zwrotu), rezerwę gotówki oraz rozpraszaj fabryki z dala od samej linii brzegowej.',
        ],
      },
    ],
    tip: 'Nigdy nie inwestuj 100% kapitału podczas szczytu bańki surowcowej — zachowaj gotówkę, by po krachu lub katastrofie tanio odbić udziały.',
  },
  {
    id: 'strategies',
    icon: '🧠',
    title: '12. Sprawdzone Strategie, Archetypy i Kontra na AI',
    subtitle: 'Gotowe ścieżki budowy imperium oraz taktyka pokonania bota „Rekina Biznesu”.',
    sections: [
      {
        heading: 'Archetypy i trzy sprawdzone ścieżki zwycięstwa',
        points: [
          '🏭 Baron Surowcowo-Przemysłowy (Gigant Przemysłowy): tańsze o 15% kopalnie/huty/drogi i +10% wydobycia. Łańcuch: Węgiel + Żelazo → Huta Stali → Prefabrykaty i Zbrojeniówka, wsparty własnymi Parkami/Szpitalami niwelującymi -15% bazowego poparcia.',
          '🔬 Monopolista Tech i Usług (Inkubator Technologiczny / Eko-Innowator): Uniwersytet + Laboratorium R&D → Patenty (Litografia EUV, Recykling, Fuzja) → Fabryka Półprzewodników, Elektronika i Wieżowce Biurowe w metropolii (pamiętaj o sporym zapasie prądu MW!).',
          '💼 Gracz Giełdowy i B2B (Fundusz Inwestycyjny / Kartel Logistyczny): +15% gotówki startowej, tańsze kredyty (-20% odsetek) i szybsza giełda — skupuj pakiety akcji w dołkach koniunktury, podpisuj dochodowe kontrakty B2B lub buduj autostrady mytowe na głównych trasach.',
        ],
      },
      {
        heading: 'Jak pokonać bota „Rekina Biznesu” (Poziom 4–5 AI)?',
        points: [
          'Nowy silnik AI botów nie marnuje budżetu na zbędne elektrownie, buduje spójną sieć dróg i mostów, agresywnie licytuje w aukcjach oraz celowo dywersyfikuje branże pod Monopol Meter.',
          'Kontra 1 — Wąskie gardła i logistyka: wykup działki w strategicznym przesmyku przed nim i nałóż zaporowe myto lub blokadę (sam zabezpiecz się Portem/Lotniskiem).',
          'Kontra 2 — Odetnij rzadkie surowce i Patenty: zbadaj szybko Ropę/Lit/Metale Rzadkie Georadarem 3×3 i wyprzedź bota w 1–2 kluczowych Patentach R&D, zanim jego przychody przyspieszą w połowie gry.',
        ],
      },
    ],
    tip: 'Przeciwko Rekinowi Biznesu w późnej grze użyj na przemian wykupów udziałów na giełdzie, lobbingu rządowego oraz embarga surowcowego, by zatrzymać jego łańcuch high-tech.',
  },
];

export const GUIDE_CHAPTERS_EN: GuideChapter[] = [
  {
    id: 'first_10_min',
    icon: '🚀',
    title: '1. First 10 Minutes (Step-by-Step Launch Plan)',
    subtitle: 'A beginner-proof opening checklist from an empty map to positive cash flow.',
    sections: [
      {
        heading: 'Steps 1–3: Plots, First Survey & Early Revenue',
        points: [
          '1. Purchase 2–3 affordable plots close to the city center first (roads are paid and built manually — keeping early distances short saves capital).',
          '2. Run your initial 🔎 Geological Surveys on nearby mountain, forest, or desert plots hunting for Coal, Iron, or Copper, then construct your first Mine on a strong deposit.',
          '3. If your first 2–3 surveys come up dry, place an affordable retail or service venue near urban blocks so liquid cash arrives on every tick immediately.',
        ],
      },
      {
        heading: 'Steps 4–6: Road Links, Lean Utilities & Bankruptcy Shield',
        points: [
          '4. Select 🛣️ Draw Road (R) and connect your mine straight to your future Steel Mill and city corridor — disconnected mines and factories halt deliveries and slash revenue.',
          '5. Watch the ⚡ 💧 🚰 🗑️ utility pill in the top bar: add Power or Water plants ONLY when net balance approaches zero (10–15% headroom is plenty).',
          '6. Keep $350K–$500K liquid cash reserve at all times for HR payroll and emergency fuel — spending down to $0 triggers Bailiff Final Payment countdowns.',
        ],
      },
    ],
    tip: 'Click "📦 Store Stock" (100% internal use) on your starter mine before breaking ground on your first Steel Mill so raw input buffers fill right away.',
  },
  {
    id: 'geo',
    icon: '🪨',
    title: '2. Geological Surveys & Plot Selection',
    subtitle: 'All underground resource seams start 100% hidden beneath the map.',
    sections: [
      {
        heading: 'Uncovering Deposits & 3×3 GPR Area Scans',
        points: [
          'Before constructing a Coal, Iron, Copper, Gold, Oil, Uranium, Lithium, or Diamond Mine, survey the tile first (🔎 Geological Survey).',
          'Researching "Deposit Geophysics & GPR" unlocks 3×3 Area Surveys with the Area (Shift) tool, cutting scanning cost and clicks.',
          'In Coalition mode, toggle geological map sharing so allies’ discoveries appear on your radar instantaneously.',
        ],
      },
      {
        heading: 'Terrain Odds & Plot Buyouts',
        points: [
          'Mountains hide coal, iron, copper, gold, uranium, rare earths, and diamonds; deserts hold oil, copper, and lithium; forests and plains can also yield rich seams.',
          'Sewage Plants, Incinerators, and Recycling Centers can be sited on forest tiles outside urban centers to minimize voter approval hits.',
          'Propose plot buyouts to rivals and AI bots anytime — richer seams and higher market valuations raise their asking price.',
        ],
      },
    ],
    tip: 'Survey clusters bordering your existing road spine rather than buying scattered remote tiles.',
  },
  {
    id: 'roads',
    icon: '🛣️',
    title: '3. Logistics, Roads, Auto-Bridges & Toll Highways',
    subtitle: 'Mandatory road connectivity and automatic bridge construction across water.',
    sections: [
      {
        heading: 'Building Roads, Automatic Bridges & Tolls',
        points: [
          'Select 🛣️ Draw Road (R) or 🟨 Draw Highway and drag across the map. No separate bridge button is needed — dragging across water tiles automatically constructs Road Bridges!',
          'Mines, smelters, factories, and power plants require road connectivity to ship inputs and outputs reliably.',
          'Road owners control tolls (Free → Prohibitive), block specific rivals, or lock down transit. Coalition allies cross friendly toll highways completely FREE (0% toll).',
        ],
      },
      {
        heading: 'Sea Ports & Air Freight',
        points: [
          'When rivals seal off land bridges with prohibitive tolls or embargoes, construct a coastal Cargo Port or Cargo Airport — air cargo routes bypass every roadblock.',
          'Switch map heatmaps to "Roads & Tolls" and enable route overlays to spot disconnected plants and traffic bottlenecks.',
        ],
      },
    ],
    tip: 'A well-placed toll highway through a narrow chokepoint or river crossing (built via auto-bridging) can bankroll half your corporate empire.',
  },
  {
    id: 'utilities',
    icon: '⚡',
    title: '4. Utilities: Power, Water, Sewage & Waste (Why Zero Profit?)',
    subtitle: 'Utilities keep core industries running — they are cost centers, not profit engines.',
    sections: [
      {
        heading: 'Why Utilities Are Not Direct Profit Centers',
        points: [
          'Power Plants, Water Stations, Sewage Plants, Incinerators, and Recycling Facilities carry steep fixed upkeep and fuel costs — spamming them drains cash rather than generating margin.',
          'Build utilities strictly to stabilize network balances for revenue-producing factories whenever ⚡ 💧 🚰 🗑️ nears zero.',
          'Fuel-fired plants (Coal, Oil/Gas, Nuclear) consume physical Coal, Fuel, or Uranium per tick — without mine output or B2B fuel deliveries, MW output plummets.',
        ],
      },
      {
        heading: 'Non-Linear Deficit Curves, Tier 2/3 Water & Recycling',
        points: [
          'Utility deficits compound steeply: 50% power or water coverage throttles factory production down to ~26%, and dropping below 20% halts production (0% revenue) while payroll keeps ticking.',
          'Water infrastructure progresses across 3 balanced tiers: early-game Water Station (+85 m³, 16 MW, Tier 1) → mid-game Water Treatment Works (+380 m³, 75 MW, Tier 3, unlocked via Municipal Waterworks tech beside waterfront & road) → late-game Desalination / Mega-Hydro Station (+900 m³, heavy 220 MW load, Tier 5, unlocked via RO Desalination after Nuclear Fission & coastal access).',
          'Geothermal plants shrug off weather events, while University-tier Recycling Plants turn solid waste into Steel, Copper, Lithium, and Rare Earths straight into your warehouse.',
        ],
      },
    ],
    tip: 'Click the ⚡ 💧 🚰 🗑️ capsule on the top HUD anytime for an exact breakdown before committing to a heavy new factory.',
  },
  {
    id: 'inputs_b2b',
    icon: '🏭',
    title: '5. Input Buffers, Stock Bars & B2B Contracts',
    subtitle: 'How physical raw-material supply chains work in SP and closed-market Multiplayer.',
    sections: [
      {
        heading: 'Input Stock Bars Explained (Concrete Example)',
        points: [
          'A Steel Mill consumes physical Iron Ore and Coal every tick, while a Semiconductor Fab requires Rare Earths and Chemicals. Open Building Panel → Finance to inspect "📦 Input & Material Buffers".',
          'Each required input displays a live fill bar: green (≥55% buffered — smooth output), amber (25–54%), or red (<25% — imminent stoppage!), plus its active source (Own Mine, B2B Contract, or Market).',
          'By default, mines sell output on the open market; toggle "📦 Store Stock" inside the mine panel and link it by road so 100% of output routes straight into your central warehouse and smelters (0% sold on spot).',
        ],
      },
      {
        heading: 'Closed Multiplayer Economy & B2B Exchange',
        points: [
          'In Multiplayer, NPC spot inputs are disabled: factories CANNOT buy missing materials off-map with cash — mine them yourself or trade with players on the B2B Exchange.',
          'B2B Contracts support multi-tick deliveries, instant Spot trades, resource-for-resource Barter, and Open Order Boards; State Tenders pay bonus cash, influence, and voter approval out of warehouse inventory.',
        ],
      },
    ],
    tip: 'Build a Central Warehouse on a road hub and stockpile cheap raw inputs during recessions so your factories never drop into red buffers.',
  },
  {
    id: 'hazards',
    icon: '🚒',
    title: '6. Hazards, Ruins, Responders & Bailiff Seizures',
    subtitle: 'Protecting high-risk plants and escaping insolvency countdowns.',
    sections: [
      {
        heading: 'Emergency Services, Choppers & Auto-Repair',
        points: [
          'High-risk industries (power plants, chemical plants, smelters, refineries, nuclear) risk fires and HAZMAT leaks. Without free Fire or HAZMAT trucks, damage hits 100% and turns facilities into Ruins.',
          'Building insurance refunds 65% of fire/HAZMAT damages, while robberies on luxury/financial venues (Jewelry, Bank, Casino, Resort, Mall) WITHOUT Police coverage (ETA ≤ 3T) reduce them to Ruins (0% robbery insurance, 100% rebuild cost!). Global Auto-Repair in Finance keeps structure integrity topped up automatically.',
          'Upgraded Fire Stations, Hospitals, and HAZMAT Bases deploy rescue helicopters that fly straight over blocked or damaged roads.',
        ],
      },
      {
        heading: 'Insolvency & Bailiff Asset Auctions',
        points: [
          'Deep negative balances start a Final Payment Warning countdown in the top bar (12 ticks standard; 9 on Crisis/Survival). If still negative when the timer hits zero, bailiffs auction prized properties until debt clears or bankruptcy hits!',
          'Emergency recovery checklist: sell an unprofitable plot, trim idle HR headcount, issue bonds, or liquidate warehouse stock.',
        ],
      },
    ],
    tip: 'Use "Eyedropper (Clone)" inside Building Panels to stamp out proven, pre-insured facility templates quickly.',
  },
  {
    id: 'tech_trees',
    icon: '🌳',
    title: '7. CEO Skill Tree, Patents & Flagship Projects',
    subtitle: 'Interactive Pan & Zoom skill graph, first-to-market Patents, and Flagship nodes.',
    sections: [
      {
        heading: 'CEO Tree (40 Skills across 5 Branches)',
        points: [
          'Drag the tree background to pan and use the mouse wheel or +/− buttons to zoom.',
          'All 5 tiers (40 nodes across 5 branches) unlock major revenue boosts, tax cuts, and logistics discounts (with fair global caps) gated by Corporate Level, CEO Skill Points, and influence.',
        ],
      },
      {
        heading: 'Exclusive Patents & Flagship Upgrades (Tier 4)',
        points: [
          'Being first worldwide to unlock major technologies (e.g., EUV Lithography, Recycling, Fusion) grants an exclusive Patent paying passive royalties across the market for 140 ticks.',
          'Every building caps its upgrade path with a "Flagship Project" highlighted by a golden aura on the map.',
        ],
      },
    ],
    tip: 'Beelining an early University + R&D Lab Patent yields compounding passive royalties well into the endgame.',
  },
  {
    id: 'diplomacy_nuke',
    icon: '☢️',
    title: '8. Coalitions, Politics & Secret Nuclear Program',
    subtitle: 'Diplomacy, national elections, trade embargoes, and strategic deterrence.',
    sections: [
      {
        heading: 'Coalitions, NAPs, Embargoes & Elections',
        points: [
          'Open Influence to create Coalitions, invite allies, sign 80-tick Non-Aggression Pacts (blocking sabotage & hostile buyouts), or slap rivals with trade & road embargoes.',
          'Periodic elections shift national policy between Free-Market, Ecological, and Interventionist governments — altering CIT, payroll burden, green subsidies, and interest rates.',
        ],
      },
      {
        heading: 'PMC Base, Missile Silos, Shields & Nuclear Program',
        points: [
          'PMC Military Bases require ≥75% voter approval; their Flagship unlocks 3×3 tactical missile strikes reducing rival blocks to rubble.',
          'Operating Uranium Mine + Enrichment + University + R&D + PMC Base reveals the Secret Nuclear Program. Enemy Intelligence Centers can detect warhead assembly, and a 5×5 blast irradiates tiles for 180 ticks!',
          'Missile Silos (max 2/player; Tier 1 in Missile Warfare) launch warehouse-resource EMP (3×3 blackout paralysis) and Ballistic salvos (3×3 ruins + fallout + International Sanctions from strike #2). Anti-Missile Shields cover a 5.2-tile dome (82% EMP / 65% Ballistic; overlapping shields stack defense!).',
        ],
      },
    ],
    tip: 'Keep voter approval above 75% via Parks, Hospitals, and Media Campaigns before building military complexes.',
  },
  {
    id: 'finance_monopol',
    icon: '🏦',
    title: '9. Banking, Stock Market, Cycles & Global Monopol Meter',
    subtitle: 'How the fair Global Domination formula works and how to ride market crashes.',
    sections: [
      {
        heading: 'How the Global Monopol Meter Works',
        points: [
          'Domination is calculated globally across ALL active players — holding a single niche or electricity alone can never cheese a victory!',
          'Weighting: sector production shares (30%) + share of total global production value (28%) + combined net worth & revenue share (30%) + breadth across industries (up to +10%), influence (up to +5%), and secret goals (+6%).',
          'Hard realism caps: power generation alone is capped at 48% Domination, and a single non-energy sector caps at 58%. Winning Domination requires multi-sector industrial reach.',
        ],
      },
      {
        heading: 'Market Cycles (Boom → Bubble → Crash) & Loans',
        points: [
          'Click the top quote strip or Full Market & Indexes to monitor 5 sector indexes and pin ★ commodities. Post-bubble crashes slash commodity prices by 45–55%!',
          'Multiplayer caps debt at 3 active bank loans (repay one in full before taking another). Hold liquid cash at bubble peaks to snap up depressed land and rival stocks during crashes.',
        ],
      },
    ],
    tip: 'Open Finance → Monopoly Analysis anytime for exact sector share breakdowns and live opponent standings.',
  },
  {
    id: 'modes_victory',
    icon: '🎮',
    title: '10. Game Modes, Scenarios & Victory Conditions',
    subtitle: 'From fast 1h PvP sprints on Supabase Cloud to deep campaigns and Billionaire Races.',
    sections: [
      {
        heading: 'Single Player & Online Multiplayer Modes',
        points: [
          'Challenge 1h (SP) / Accelerated MP (~1h): timed sprint — top net worth or earliest victory condition wins when time expires.',
          'Free Play / Endless (SP) & Long Campaign (MP): relaxed pace with zero match clock.',
          'Weekly Challenge: official fixed-seed competition with banned building rules and weekly leaderboard records.',
          'Multiplayer runs over both direct PeerJS WebRTC P2P (with TURN/TURNS:443 relay) and Cloud Server (Supabase Realtime WebSocket over HTTPS:443 — built for 4G/5G hotspots and CGNAT firewalls).',
        ],
      },
      {
        heading: 'Victory Conditions & Scenarios',
        points: [
          '👑 Solo Domination (65–95%, default 75%): reach the global Monopol Meter target independently.',
          '🤝 Coalition Domination: win together as an alliance through combined market dominance and infrastructure.',
          '💰 Billionaire Race (Capital Race): choose a Net Worth target — $100M, $250M, $500M, or $1B — first corporation whose cash + assets + stock + shares hit the target wins immediately!',
          '🏆 Ranked 1h Hardcore League (1× Autarky): official solo competitive mode — Hard difficulty, 0 AI bots, speed strictly locked to 1× (Read-Only Pause allowed for inspection), 100% Autarky (no global market buying), identical weekly map seed (LIGA-YYYY-WXX), and Ironman single autosave. When the 60:00 clock finishes, logged-in scores publish to the official Ranked 1h Leaderboard!',
          'Scenarios (all 6 free from minute 1!): Fallen Giant (battle rivals in live Syndicate auctions for 4 unique Monopoly Mega-Structures starting Tick 22), Green Transition (Tick 40 CO₂ tax & incinerator ban), Corporate Cold War (NORD vs SUD blocs, cheaper espionage, min 2 AI), Gold & Diamond Rush (richer veins & -45% surveys), and Missile Warfare (exclusive Online PvP with 0 AI bots — Missile Silos, Anti-Missile Shields & Sanctions).',
        ],
      },
    ],
    tip: 'In Billionaire Race mode, the top HUD bar replaces % domination with a live capital progress gauge (`💰 Net Worth / Target (%)`).',
  },
  {
    id: 'events_disasters',
    icon: '🌪️',
    title: '11. Random Events, Crises, Bubbles & Disasters',
    subtitle: 'Reading newspaper forecasts ahead of impact and mitigating every shock.',
    sections: [
      {
        heading: 'Forecasts, Crises, Deregulation & Strikes',
        points: [
          '"Capital Voice & Market Forecasts" issues advance warnings ticks before major events strike — check unread news badges promptly!',
          'Oil Strait Crisis / Severe Drought: stockpile oil, fuel & water before peak prices, lock fixed B2B contracts, and research Closed-Loop Cooling + Renewables.',
          'Union Strike Wave & Payroll Tax Hikes: avoid bloating low-skill headcounts; invest in HR Training courses and Automation modules inside plants.',
          'Deregulation Packages, Tech Booms & State Tenders: expand aggressively during deregulation windows and fulfill warehouse State Tenders for cash, influence & voter boosts.',
        ],
      },
      {
        heading: 'Optional Natural Disasters (Disabled by Default)',
        points: [
          'Natural disasters (Earthquakes, River Floods, Tornadoes, Extreme Heatwaves, Solar Storms) start DISABLED by default in new SP and MP matches.',
          'When enabled in Match Setup/Lobby (or with Extreme Climate), keep Auto-Repair active, enable 65% insurance policies, hold cash reserves, and diversify plants away from coastal floodzones.',
        ],
      },
    ],
    tip: 'Never over-leverage during speculative market bubbles — liquidity is both your crisis shield and crash buying power.',
  },
  {
    id: 'strategies',
    icon: '🧠',
    title: '12. Proven Strategies, Archetypes & Beating AI Sharks',
    subtitle: 'Blueprint playstyles for every archetype and counterplay against Level 4–5 Business Shark bots.',
    sections: [
      {
        heading: 'Archetypes & Three Proven Winning Blueprints',
        points: [
          '🏭 Industrial & Resource Baron (Industrial Giant): -15% heavy plant/road cost & +10% mining output. Build Coal + Iron → Steel Mill → Prefabs & Weapons, pairing early Parks/Hospitals to offset the -15% approval penalty.',
          '🔬 High-Tech & Services Monopolist (Tech Incubator / Eco-Innovator): rush University + R&D Lab → grab Patents (EUV, Recycling, Fusion) → Semiconductor Fabs, Electronics, and downtown Office Towers (ensure strong MW headroom!).',
          '💼 Stock & B2B Financier (Investment Fund / Logistics Cartel): +15% starting cash, -20% loan interest, early stock market access — buy rival equity during crashes, broker B2B spreads, or monetize toll highways.',
        ],
      },
      {
        heading: 'How to Defeat "Business Shark" AI (Level 4–5)',
        points: [
          'Smart AI bots never waste cash spamming idle utilities, link roads and bridges coherently, scan rich seams, bid in auctions, and expand across sectors for Monopol Meter progress.',
          'Counter 1 — Chokepoint & Toll Control: claim river crossings or map corridors first with toll highways/blockades while routing your own freight via Sea Ports or Cargo Airports.',
          'Counter 2 — Patent & Rare Resource Denial: scan Rare Earths/Oil/Lithium with 3×3 GPR early, seize R&D Patents before the bot scales, and hit it with Embargoes + rival stock buyouts late-game.',
        ],
      },
    ],
    tip: 'Against Business Shark bots, securing just 1–2 strategic Patents plus choking their Rare Earth supply stalls their high-tech margin curve.',
  },
];
