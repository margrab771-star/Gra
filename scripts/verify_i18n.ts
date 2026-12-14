import assert from 'node:assert/strict';
import { EVENT_TEMPLATES } from '../src/data/events';
import { GUIDE_CHAPTERS_EN, GUIDE_CHAPTERS_PL } from '../src/data/guideChapters';
import { en as EN_DICT } from '../src/i18n/en';
import { pl as PL_DICT } from '../src/i18n/pl';
import {
  localizeAiStrategy,
  localizeDisplayName,
  localizeNewsArticle,
  localizeNotification,
} from '../src/i18n/dataTranslations';
import { formatGameDate, localizeDateLabel } from '../src/utils/formatters';

console.log('=== Market Dominion v1.5 i18n Parity & Zero-Polish-Leak Verification ===');

// 1. Exact PL/EN dictionary key parity
const plKeys = Object.keys(PL_DICT).sort();
const enKeys = Object.keys(EN_DICT).sort();
const missingInEn = plKeys.filter((k) => !(k in EN_DICT));
const extraInEn = enKeys.filter((k) => !(k in PL_DICT));

assert.equal(missingInEn.length, 0, `Missing keys in EN_DICT: ${missingInEn.join(', ')}`);
assert.equal(extraInEn.length, 0, `Extra keys in EN_DICT not in PL_DICT: ${extraInEn.join(', ')}`);
console.log(`1) PASS: PL/EN key parity exact (${plKeys.length}/${enKeys.length} keys, 0 missing, 0 extra).`);

// 2. Guide chapters parity & zero outdated terms
assert.equal(GUIDE_CHAPTERS_PL.length, GUIDE_CHAPTERS_EN.length, 'Guide chapter count PL vs EN must match');
const enGuideBlob = JSON.stringify(GUIDE_CHAPTERS_EN);
assert.equal(enGuideBlob.includes('Store %'), false, 'EN guide must not reference removed Store % slider');
assert.equal(enGuideBlob.includes('Tiers 5–8'), false, 'EN guide must not reference nonexistent CEO Tiers 5–8');
assert.ok(enGuideBlob.includes('1h Hardcore League'), 'EN guide must document 1h Hardcore League');
assert.equal(/autark/i.test(enGuideBlob), false, 'EN guide must not use jargon "Autarky"');
const plGuideBlob = JSON.stringify(GUIDE_CHAPTERS_PL);
assert.equal(plGuideBlob.includes('Magazynuj %'), false, 'PL guide must not reference removed Magazynuj % slider');
assert.equal(plGuideBlob.includes('Tier 5–8'), false, 'PL guide must not reference nonexistent CEO Tier 5–8');
assert.ok(plGuideBlob.includes('Liga 1h Hardcore'), 'PL guide must document Liga 1h Hardcore');
assert.equal(/autarki/i.test(plGuideBlob), false, 'PL guide must not use jargon "Autarkia"');
assert.equal(/autarki|autarky/i.test(JSON.stringify(PL_DICT) + JSON.stringify(EN_DICT)), false, 'Dictionaries must not contain Autarkia/Autarky');
console.log(`2) PASS: Guide chapters (${GUIDE_CHAPTERS_PL.length}/${GUIDE_CHAPTERS_EN.length}) up to date with zero outdated instructions.`);

// 3. All 17 EVENT_TEMPLATES active headlines + forecasts translate cleanly in EN (NO Oil Crisis fallback bug!)
const POLISH_DIACRITIC_RE = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
let forecastCount = 0;
for (const tpl of EVENT_TEMPLATES) {
  const activeArt = localizeNewsArticle(
    {
      id: `evt_${tpl.id}_10`,
      headline: tpl.headline,
      brief: tpl.body,
      fullText: tpl.body,
      analysis: tpl.analysis,
      hints: tpl.hints,
      type: 'negative',
      dateLabel: '09 Lis 2026',
      tick: 10,
      read: false,
    },
    'en'
  );
  assert.notEqual(activeArt.headline, tpl.headline, `Active event "${tpl.name}" was NOT localized in EN!`);
  assert.equal(
    POLISH_DIACRITIC_RE.test(`${activeArt.headline} ${activeArt.brief} ${activeArt.analysis}`),
    false,
    `Polish leak detected in EN active event "${tpl.name}": ${activeArt.headline}`
  );
  assert.equal(activeArt.dateLabel, 'Nov 9, 2026', `Baked Polish dateLabel must localize to EN, got "${activeArt.dateLabel}"`);

  if (tpl.forecastHeadline) {
    forecastCount++;
    const fcArt = localizeNewsArticle(
      {
        id: `fc_${tpl.id}_10`,
        headline: `[PROGNOZA] ${tpl.forecastHeadline}`,
        brief: tpl.forecastBody ?? tpl.body,
        fullText: tpl.forecastBody ?? tpl.body,
        analysis: tpl.analysis,
        hints: tpl.hints,
        type: 'forecast',
        dateLabel: '14 Paź 2027',
        tick: 10,
        read: false,
      },
      'en'
    );
    assert.ok(fcArt.headline.startsWith('[FORECAST]'), `Forecast for "${tpl.name}" missing [FORECAST] prefix`);
    assert.equal(
      POLISH_DIACRITIC_RE.test(`${fcArt.headline} ${fcArt.brief}`),
      false,
      `Polish leak in EN forecast for "${tpl.name}": ${fcArt.headline}`
    );
    if (tpl.id !== 'oil_crisis_strait') {
      assert.equal(
        fcArt.brief.toLowerCase().includes('naval standoffs along the main crude strait'),
        false,
        `Forecast copy-paste bug: "${tpl.name}" fell through to Oil Crisis text!`
      );
    }
    assert.equal(fcArt.dateLabel, 'Oct 14, 2027');
  }
}
console.log(`3) PASS: All ${EVENT_TEMPLATES.length} events & ${forecastCount} forecasts localized in EN with 0 Polish leaks and 0 Oil-Crisis fallthrough.`);

// 4. Dynamic dates, guest display name & MP notification localization
assert.equal(localizeDateLabel('09 Lis 2026', 'en'), 'Nov 9, 2026');
assert.equal(localizeDateLabel('Nov 9, 2026', 'pl'), '09 Lis 2026');
assert.equal(formatGameDate({ day: 30, month: 2, year: 2028, hour: 8, minute: 0, tick: 60 }, 'en'), 'Feb 30, 2028');
assert.equal(localizeDisplayName('Prezes Gość', 'en'), 'Guest CEO');
assert.equal(localizeDisplayName('Prezes', 'en'), 'CEO');
assert.equal(localizeAiStrategy('Inwestor Gruntowy', 'Inwestor Gruntowy', 'en'), 'Land Investor');

// 5. Sector crash/bubble & welcome news localization (zero Polish leaks)
const sectorNewsSamples = [
  { id: 'welcome_edition', headline: 'Market Dominion: Rynek otwarty! Nowi gracze ruszają po dominację' },
  { id: 'mkt_10_industry', headline: '📉 KRACH rynkowy: Indeks Przemysłu Ciężkiego (IND)' },
  { id: 'mkt_11_energy', headline: '📉 KRACH rynkowy: Indeks Energetyczny (NRG)' },
  { id: 'mkt_12_tech', headline: '🔥 Bańka spekulacyjna: Indeks High-Tech i Baterii (TEC)' },
  { id: 'mkt_13_gold_luxury', headline: '🔥 Bańka spekulacyjna: Indeks Złota i Luksusu (GLD)' },
  { id: 'mkt_14_green', headline: '📉 KRACH rynkowy: Indeks Żywności i Mediów (ECO)' },
];
for (const sample of sectorNewsSamples) {
  const localized = localizeNewsArticle(
    {
      id: sample.id,
      headline: sample.headline,
      brief: 'Test brief',
      fullText: 'Test body',
      analysis: 'Test analysis',
      hints: [],
      type: 'negative',
      dateLabel: '12 Lis 2026',
      tick: 12,
      read: false,
    },
    'en'
  );
  assert.notEqual(localized.headline, sample.headline, `Sample "${sample.headline}" must translate in EN`);
  assert.equal(
    POLISH_DIACRITIC_RE.test(`${localized.headline} ${localized.brief} ${localized.fullText}`),
    false,
    `Polish leak detected in EN news "${sample.headline}" -> "${localized.headline}"`
  );
  assert.equal(localized.headline.includes('Indeks'), false, `Unlocalized "Indeks" leaked in "${localized.headline}"`);
  assert.equal(localized.headline.includes('KRACH'), false, `Unlocalized "KRACH" leaked in "${localized.headline}"`);
  assert.equal(localized.dateLabel, 'Nov 12, 2026');
}
const locNotif = localizeNotification(
  {
    id: 'n1',
    title: 'Badania ukończone',
    message: 'Technologia "Georadar" została wdrożona!',
    severity: 'success',
    tick: 5,
  },
  'en'
);
assert.equal(locNotif.title, 'Research Complete');
assert.equal(POLISH_DIACRITIC_RE.test(locNotif.message), false);
console.log('4) PASS: Dynamic Intl date formatting, Guest CEO display name & client-side MP notification localization verified.');

console.log('\nALL v1.5 i18n VERIFICATION CHECKS PASSED!');
