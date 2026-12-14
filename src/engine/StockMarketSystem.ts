import { isClosedEconomyMode } from '../config/gameConfig';
import { getArchetypeDefinition } from '../data/archetypes';
import { getCurrentLanguage } from '../i18n';
import { formatCompactMoney, formatGameDate, formatMoney } from '../utils/formatters';
import { getResourcePrice, getUnifiedDebtStatus } from './EconomyEngine';
import type { CorporateStock, GameState, Player } from './types';

export function syncCorporateStocks(state: GameState): void {
  if (!state.stocks) state.stocks = [];
  const nextStocks: CorporateStock[] = [];

  for (const p of state.players) {
    if (p.isEliminated) continue;
    const existing = state.stocks.find((s) => s.companyId === p.id);
    const fundamentalPrice = Math.max(
      18,
      Math.round(
        (p.netWorth / 100_000 + Math.max(-15, p.cashFlowPerMin / 25_000) + p.reputation * 0.4) *
          (1 - (p.inspectionRisk ?? 0) * 0.0025)
      )
    );
    const prevPrice = existing?.sharePrice ?? fundamentalPrice;
    const newPrice = Math.max(
      12,
      Math.round(prevPrice * 0.65 + fundamentalPrice * 0.35)
    );
    const changePct =
      prevPrice > 0 ? Number((((newPrice - prevPrice) / prevPrice) * 100).toFixed(2)) : 0;

    const rawShareVal = newPrice * 450;
    const capDivPerPctTick = Math.round(rawShareVal * 0.0055);
    const cashDivPerPctTick =
      p.cashFlowPerMin > 10_000
        ? Math.min(capDivPerPctTick, Math.round((p.cashFlowPerMin / 60) * 0.0022))
        : 0;
    const dividendPerShare = Math.max(0, cashDivPerPctTick);

    nextStocks.push({
      companyId: p.id,
      companyName: p.companyName,
      color: p.color,
      sharePrice: newPrice,
      previousPrice: prevPrice,
      changePercent: changePct,
      priceHistory: [...(existing?.priceHistory ?? [newPrice]).slice(-23), newPrice],
      dividendPerShareTick: dividendPerShare,
      totalDividendsPaid: existing?.totalDividendsPaid ?? 0,
      holdings: existing?.holdings ?? { [p.id]: 100 },
      buybackReserve: existing?.buybackReserve ?? 0,
    });
  }

  state.stocks = nextStocks;
}

export function tradeCorporateStock(
  state: GameState,
  buyer: Player,
  targetCompanyId: string,
  shareDeltaPercent: number
): { ok: boolean; message: string } {
  const en = getCurrentLanguage() === 'en';
  if (state.speed === 0) {
    return {
      ok: false,
      message: en
        ? 'Unpause the game to trade corporate shares.'
        : 'Wznów symulację (wyłącz pauzę), aby handlować akcjami spółek.',
    };
  }
  if (!Number.isFinite(shareDeltaPercent) || shareDeltaPercent === 0) {
    return {
      ok: false,
      message: en ? 'Invalid share trade quantity.' : 'Nieprawidłowa wielkość zlecenia giełdowego.',
    };
  }
  if (!state.stocks || state.stocks.length === 0) {
    syncCorporateStocks(state);
  }
  const stock = state.stocks.find((s) => s.companyId === targetCompanyId);
  const targetPlayer = state.players.find((p) => p.id === targetCompanyId);
  if (!stock || !targetPlayer) {
    return {
      ok: false,
      message: en ? 'Target company not found on the stock exchange.' : 'Nie znaleziono wybranej spółki na giełdzie.',
    };
  }
  if (targetCompanyId === buyer.id) {
    return {
      ok: false,
      message: en
        ? 'You automatically hold your own controlling stake at match start.'
        : 'Własny pakiet kontrolny posiadasz automatycznie na starcie.',
    };
  }

  const currentStake = stock.holdings[buyer.id] ?? 0;
  const issuerStake = stock.holdings[targetCompanyId] ?? 100;

  // Zakup akcji (+5% lub +10%): rozliczenie kapitałowe 1:1 z prowizją maklerską (75% do rezerwy wykupu chroniącej emitenta)
  if (shareDeltaPercent > 0) {
    const buyPct = Math.min(Math.round(shareDeltaPercent), issuerStake);
    if (buyPct <= 0) {
      return {
        ok: false,
        message: en
          ? 'The owner has no remaining float shares available to sell.'
          : 'Właściciel wyczerpał pulę wolnych udziałów na sprzedaż.',
      };
    }
    const cost = Math.round(buyPct * stock.sharePrice * 450);
    if (buyer.cash < cost) {
      return {
        ok: false,
        message: en
          ? `Insufficient cash to buy ${buyPct}% shares (${formatMoney(cost)}).`
          : `Brak środków na zakup ${buyPct}% akcji (${formatMoney(cost)}).`,
      };
    }

    const brokerFee = Math.round(cost * 0.04);
    const netInflow = cost - brokerFee;
    const toIssuer = Math.round(netInflow * 0.25);
    const toReserve = Math.max(0, netInflow - toIssuer);

    buyer.cash -= cost;
    targetPlayer.cash += toIssuer;
    stock.buybackReserve = (stock.buybackReserve ?? 0) + toReserve;
    stock.holdings[buyer.id] = currentStake + buyPct;
    stock.holdings[targetCompanyId] = Math.max(0, issuerStake - buyPct);

    if (stock.holdings[buyer.id] >= 15) {
      buyer.spiedPlayers[targetCompanyId] = Math.max(buyer.spiedPlayers[targetCompanyId] ?? 0, 20);
    }

    return {
      ok: true,
      message: en
        ? `Bought ${buyPct}% of ${targetPlayer.companyName} for ${formatMoney(cost)} (4% brokerage fee).`
        : `Kupiono ${buyPct}% akcji ${targetPlayer.companyName} za ${formatMoney(cost)} (prowizja 4%).`,
    };
  }

  // Sprzedaż posiadanych akcji (-5% lub -10%): najpierw rezerwa giełdowa, maks. 25% nadwyżki gotówki emitenta (ochrona przed drenażem!)
  const requestedSell = Math.min(Math.round(Math.abs(shareDeltaPercent)), currentStake);
  if (requestedSell <= 0) {
    return {
      ok: false,
      message: en ? 'You hold no shares in this company to sell.' : 'Nie posiadasz udziałów tej firmy do sprzedaży.',
    };
  }

  const pricePerPct = Math.max(1, stock.sharePrice * 425);
  const availReserve = Math.max(0, stock.buybackReserve ?? 0);
  const availIssuerCash = Math.round(Math.max(0, targetPlayer.cash - 250_000) * 0.25);
  const totalLiquidity = availReserve + availIssuerCash;
  const maxAffordablePct = Math.floor(totalLiquidity / pricePerPct);
  const sellPct = Math.min(requestedSell, maxAffordablePct);
  if (sellPct <= 0) {
    return {
      ok: false,
      message: en
        ? `${targetPlayer.companyName} currently lacks buyback reserve liquidity (reserve: ${formatMoney(availReserve)}).`
        : `${targetPlayer.companyName} nie posiada obecnie płynnej rezerwy na odkup udziałów (rezerwa: ${formatMoney(availReserve)}).`,
    };
  }

  const proceeds = Math.round(sellPct * pricePerPct);
  const fromReserve = Math.min(availReserve, proceeds);
  const fromIssuer = Math.max(0, proceeds - fromReserve);

  stock.buybackReserve = Math.max(0, availReserve - fromReserve);
  targetPlayer.cash -= fromIssuer;
  buyer.cash += proceeds;
  stock.holdings[buyer.id] = Math.max(0, currentStake - sellPct);
  stock.holdings[targetCompanyId] = issuerStake + sellPct;
  return {
    ok: true,
    message: en
      ? `Sold ${sellPct}% of ${targetPlayer.companyName} for ${formatMoney(proceeds)}.`
      : `Sprzedano ${sellPct}% akcji ${targetPlayer.companyName} za ${formatMoney(proceeds)}.`,
  };
}

export function issueCorporateBondForPlayer(
  state: GameState,
  player: Player,
  amount: number
): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  if (state.settings.mutators?.noLoans) {
    return {
      ok: false,
      error: en
        ? 'No Loans Mutator: corporate bond issuance is disabled in this match.'
        : 'Mutator "Bez Kredytów": emisja obligacji dłużnych jest wyłączona w tej rozgrywce.',
    };
  }
  const minCorpLvl = Math.max(1, 2 + getArchetypeDefinition(player.archetype).modifiers.stockAccessCorpLevelDelta);
  if (player.corporationLevel < minCorpLvl) {
    return {
      ok: false,
      error: en
        ? `Corporate bonds require at least Corporation Level ${minCorpLvl}.`
        : `Emisja obligacji korporacyjnych wymaga min. Etapu ${minCorpLvl}.`,
    };
  }
  if ((player.bonds?.length ?? 0) >= 3) {
    return {
      ok: false,
      error: en
        ? 'Maximum limit of 3 active corporate bond series reached.'
        : 'Osiągnięto limit 3 równoległych serii obligacji korporacyjnych.',
    };
  }
  const activeBondDebt = (player.bonds ?? []).reduce((s, b) => s + b.principal, 0);
  const leverageMult =
    player.corporationLevel >= 5
      ? 0.65
      : player.corporationLevel >= 4
        ? 0.55
        : player.corporationLevel >= 3
          ? 0.45
          : 0.35;
  const maxDebtCap = Math.max(1_000_000, Math.round(Math.max(0, player.netWorth) * leverageMult));
  if (!Number.isFinite(amount) || amount < 250_000 || amount > 5_000_000) {
    return {
      ok: false,
      error: en
        ? `Bond issuance must be between ${formatCompactMoney(250_000)} and ${formatCompactMoney(5_000_000)}.`
        : 'Wartość emisji musi mieścić się między 250 tys. a 5 mln zł.',
    };
  }
  if (activeBondDebt + amount > maxDebtCap) {
    return {
      ok: false,
      error: en
        ? `Corporate debt limit exceeded (${formatCompactMoney(activeBondDebt + amount)} / ${formatCompactMoney(maxDebtCap)} max for Level ${player.corporationLevel}).`
        : `Przekroczono limit zadłużenia obligacyjnego (${formatCompactMoney(activeBondDebt + amount)} / ${formatCompactMoney(maxDebtCap)} maks. dla Etapu ${player.corporationLevel}).`,
    };
  }
  const unified = getUnifiedDebtStatus(player);
  if (unified.totalDebt + amount > unified.maxTotalDebt) {
    return {
      ok: false,
      error: en
        ? `Combined loan & bond debt cap exceeded (${formatCompactMoney(unified.totalDebt + amount)} / ${formatCompactMoney(unified.maxTotalDebt)}).`
        : `Przekroczono łączny limit zadłużenia kredytowo-obligacyjnego (${formatCompactMoney(unified.totalDebt + amount)} / ${formatCompactMoney(unified.maxTotalDebt)}).`,
    };
  }

  const rate = Math.max(
    0.065,
    Number((state.baseInterestRate * 1.45 + (player.bonds?.length ?? 0) * 0.015).toFixed(4))
  );
  const duration = 30;
  const totalRepay = Math.round(amount * (1 + rate));
  const perTick = Math.round(totalRepay / duration);

  player.cash += amount;
  if (!player.bonds) player.bonds = [];
  player.bonds.push({
    id: `bond_${state.time.tick}_${Math.random().toString(36).slice(2, 6)}`,
    issuerId: player.id,
    principal: amount,
    couponRate: rate,
    remainingAmount: totalRepay,
    paymentPerTick: perTick,
    remainingTicks: duration,
  });
  return { ok: true };
}

export function buyTreasuryBondForPlayer(
  state: GameState,
  player: Player,
  amount: number
): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  const cleanAmount = Math.round(amount);
  if (cleanAmount < 250_000 || cleanAmount > 2_500_000) {
    return {
      ok: false,
      error: en
        ? 'Treasury bond tranche must be between 250k and 2.5M.'
        : 'Transza obligacji skarbowych musi wynosić od 250 tys. do 2,5 mln zł.',
    };
  }
  if ((player.treasuryBonds?.length ?? 0) >= 3) {
    return {
      ok: false,
      error: en
        ? 'Maximum limit of 3 active Treasury Bond series reached.'
        : 'Osiągnięto limit 3 aktywnych serii obligacji skarbowych.',
    };
  }
  const activeTreasurySum = (player.treasuryBonds ?? []).reduce((s, tb) => s + tb.principal, 0);
  const maxPortfolioCap = Math.max(2_500_000, Math.round(Math.max(0, player.netWorth) * 0.3));
  if (activeTreasurySum + cleanAmount > maxPortfolioCap) {
    return {
      ok: false,
      error: en
        ? `Treasury bond portfolio capped at ${formatCompactMoney(maxPortfolioCap)} (30% net worth).`
        : `Limit portfela obligacji skarbowych to ${formatCompactMoney(maxPortfolioCap)} (30% wartości firmy).`,
    };
  }
  if (player.cash < cleanAmount) {
    return {
      ok: false,
      error: en
        ? `Insufficient cash (${formatMoney(cleanAmount)} required).`
        : `Niewystarczająca gotówka (wymagane ${formatMoney(cleanAmount)}).`,
    };
  }

  player.cash -= cleanAmount;
  if (!player.treasuryBonds) player.treasuryBonds = [];
  // Bezpieczny kupon skarbowy 0.20%/cykl (celowo znacznie poniżej rentowności fabryk i kosztu długu!)
  const yieldPerTick = Math.round(cleanAmount * 0.002);
  player.treasuryBonds.push({
    id: `tbond_${state.time.tick}_${Math.random().toString(36).slice(2, 6)}`,
    principal: cleanAmount,
    yieldPerTick,
    remainingTicks: 30,
    totalYieldEarned: 0,
  });
  return { ok: true };
}

export function redeemTreasuryBondForPlayer(
  player: Player,
  bondId: string
): { ok: boolean; error?: string; payout?: number } {
  const en = getCurrentLanguage() === 'en';
  const list = player.treasuryBonds ?? [];
  const idx = list.findIndex((b) => b.id === bondId);
  if (idx === -1) {
    return {
      ok: false,
      error: en ? 'Treasury bond not found.' : 'Nie znaleziono obligacji skarbowej.',
    };
  }
  const bond = list[idx];
  const payout = bond.remainingTicks <= 0 ? bond.principal : Math.round(bond.principal * 0.98);
  player.cash += payout;
  player.treasuryBonds = list.filter((b) => b.id !== bondId);
  return { ok: true, payout };
}

export function executeGreyMarketActionForPlayer(
  state: GameState,
  player: Player,
  actionId: 'black_arms' | 'black_fuel' | 'tax_shelter' | 'bribe_auditor'
): { ok: boolean; message: string } {
  const en = getCurrentLanguage() === 'en';
  if (state.speed === 0) {
    return {
      ok: false,
      message: en
        ? 'Unpause the simulation to execute grey-market operations.'
        : 'Wznów symulację (wyłącz pauzę), aby wykonywać operacje w szarej strefie.',
    };
  }
  const isMpClosedEconomy = isClosedEconomyMode(state.settings.mode);
  const fortressRiskMult = player.entrepreneurSkills?.['ent_neg_fortress'] === 'done' ? 0.65 : 1;
  player.inspectionRisk = player.inspectionRisk ?? 0;
  player.actionCooldowns = player.actionCooldowns ?? {};

  const cdKey = `grey_${actionId}`;
  const cdLeft = player.actionCooldowns[cdKey] ?? 0;
  if (cdLeft > 0) {
    return {
      ok: false,
      message: en
        ? `Operation on cooldown (${cdLeft} cycles remaining).`
        : `Operacja wymaga odczekania (pozostało ${cdLeft} cykli).`,
    };
  }

  switch (actionId) {
    case 'black_arms': {
      if (isMpClosedEconomy) {
        return {
          ok: false,
          message: en
            ? 'Closed MP Economy: off-market black-market arms imports are disabled.'
            : 'Gospodarka zamknięta Multiplayer: import broni z czarnego rynku spoza mapy jest wyłączony.',
        };
      }
      const mktPrice = getResourcePrice(state, 'weapons');
      const qty = 20;
      const cost = Math.round(qty * mktPrice * 0.85);
      if (player.cash < cost) {
        return {
          ok: false,
          message: en
            ? `Insufficient cash for black-market purchase (${formatMoney(cost)}).`
            : `Brak środków na zakup z szarej strefy (${formatMoney(cost)}).`,
        };
      }
      player.cash -= cost;
      player.warehouseStockpile.weapons = (player.warehouseStockpile.weapons ?? 0) + qty;
      const riskGain = Math.round(18 * fortressRiskMult);
      player.inspectionRisk = Math.min(100, player.inspectionRisk + riskGain);
      player.actionCooldowns[cdKey] = 18;
      player.actionCooldowns['sell_lock_weapons'] = 12;
      return {
        ok: true,
        message: en
          ? `Black-market shipment: +${qty} pcs Weapons for ${formatMoney(cost)} (-15% vs exchange, 12-tick spot sale lock). Audit risk +${riskGain}%!`
          : `Dostawa z szarej strefy: +${qty} szt. Broni za ${formatMoney(cost)} (-15% od giełdy, zakaz odsprzedaży spot przez 12 tur). Ryzyko kontroli +${riskGain}%!`,
      };
    }

    case 'black_fuel': {
      if (isMpClosedEconomy) {
        return {
          ok: false,
          message: en
            ? 'Closed MP Economy: off-market black-market fuel imports are disabled.'
            : 'Gospodarka zamknięta Multiplayer: import paliwa z czarnego rynku spoza mapy jest wyłączony.',
        };
      }
      const fuelP = getResourcePrice(state, 'fuel');
      const chemP = getResourcePrice(state, 'chemicals');
      const cost = Math.round((50 * fuelP + 25 * chemP) * 0.84);
      if (player.cash < cost) {
        return {
          ok: false,
          message: en ? `Insufficient cash (${formatMoney(cost)}).` : `Brak gotówki (${formatMoney(cost)}).`,
        };
      }
      player.cash -= cost;
      player.warehouseStockpile.fuel = (player.warehouseStockpile.fuel ?? 0) + 50;
      player.warehouseStockpile.chemicals = (player.warehouseStockpile.chemicals ?? 0) + 25;
      const fuelRiskGain = Math.round(15 * fortressRiskMult);
      player.inspectionRisk = Math.min(100, player.inspectionRisk + fuelRiskGain);
      player.actionCooldowns[cdKey] = 18;
      player.actionCooldowns['sell_lock_fuel'] = 10;
      player.actionCooldowns['sell_lock_chemicals'] = 10;
      return {
        ok: true,
        message: en
          ? `Black market: +50 fuel and +25 chemicals off the books (10-tick spot sale lock)! Audit risk +${fuelRiskGain}%.`
          : `Czarny rynek: +50 paliwa i +25 chemikaliów poza oficjalnym obrotem (zakaz odsprzedaży spot 10 tur)! Ryzyko kontroli +${fuelRiskGain}%.`,
      };
    }

    case 'tax_shelter': {
      player.activeTaxReliefTicks = Math.max(player.activeTaxReliefTicks, 18);
      const shelterRiskGain = Math.round(20 * fortressRiskMult);
      player.inspectionRisk = Math.min(100, player.inspectionRisk + shelterRiskGain);
      player.actionCooldowns[cdKey] = 24;
      return {
        ok: true,
        message: en
          ? `Offshore tax haven active: -40% Corporate Tax for 18 ticks (Audit risk +${shelterRiskGain}%).`
          : `Raj podatkowy uruchomiony: -40% podatku CIT przez 18 cykli (Ryzyko kontroli +${shelterRiskGain}%).`,
      };
    }

    case 'bribe_auditor': {
      const cost = Math.max(95_000, Math.round(Math.max(0, player.netWorth) * 0.015));
      if (player.cash < cost) {
        return {
          ok: false,
          message: en ? `Insufficient funds (${formatMoney(cost)}).` : `Brak środków (${formatMoney(cost)}).`,
        };
      }
      player.cash -= cost;
      player.inspectionRisk = Math.max(0, player.inspectionRisk - 30);
      player.actionCooldowns[cdKey] = 15;
      return {
        ok: true,
        message: en
          ? `Ledger discrepancies scrubbed for ${formatMoney(cost)} — audit risk dropped by 30% (now: ${Math.round(player.inspectionRisk)}%).`
          : `Zatuszowano dokumentację księgową za ${formatMoney(cost)} — ryzyko kontroli spadło o 30% (obecnie: ${Math.round(player.inspectionRisk)}%).`,
      };
    }
  }
}

export function processStockDividendsAndBondsTick(state: GameState): void {
  syncCorporateStocks(state);

  // 1. Kupony obligacji korporacyjnych
  for (const player of state.players) {
    if (!player.bonds) player.bonds = [];
    const remaining = [];
    for (const bond of player.bonds) {
      const pay = Math.min(bond.remainingAmount, bond.paymentPerTick);
      player.cash -= pay;
      bond.remainingAmount -= pay;
      bond.remainingTicks -= 1;
      player.lastTickCostsByCategory['Raty Kredytowe'] =
        (player.lastTickCostsByCategory['Raty Kredytowe'] ?? 0) + pay;
      if (bond.remainingAmount > 0 && bond.remainingTicks > 0) {
        remaining.push(bond);
      }
    }
    player.bonds = remaining;

    // 1b. Odsetki z bezpiecznych Obligacji Skarbowych Państwa (automatyczny zwrot kapitału po zapadnięciu)
    if (player.treasuryBonds && player.treasuryBonds.length > 0) {
      const nextTreasury: typeof player.treasuryBonds = [];
      for (const tb of player.treasuryBonds) {
        if (tb.remainingTicks > 0) {
          player.cash += tb.yieldPerTick;
          tb.totalYieldEarned += tb.yieldPerTick;
          tb.remainingTicks -= 1;
          player.lastTickRevenueByCategory['Dywidendy z Akcji'] =
            (player.lastTickRevenueByCategory['Dywidendy z Akcji'] ?? 0) + tb.yieldPerTick;
        }
        if (tb.remainingTicks <= 0) {
          player.cash += tb.principal;
        } else {
          nextTreasury.push(tb);
        }
      }
      player.treasuryBonds = nextTreasury;
    }

    // 2. Kontrwywiad / Lobby stopniowo zmniejsza ryzyko kontroli, ale wysokie ryzyko grozi skandalem
    const hasCounterIntel = state.plots.some(
      (pl) =>
        pl.ownerId === player.id &&
        pl.building?.isActive &&
        (pl.building.type === 'policeStation' || pl.building.type === 'lobbyOffice')
    );
    player.inspectionRisk = Math.max(
      0,
      (player.inspectionRisk ?? 0) - (hasCounterIntel ? 1.8 : 0.6)
    );

    if (player.inspectionRisk >= 42 && Math.random() < (player.inspectionRisk - 32) * 0.0065) {
      const penalty = Math.round(Math.max(120_000, player.cash * 0.06));
      player.cash -= penalty;
      player.inspectionRisk = Math.max(10, player.inspectionRisk - 35);
      player.reputation = Math.max(5, player.reputation - 15);
      state.voterMood = Math.max(-100, state.voterMood - 10);

      const stock = state.stocks.find((s) => s.companyId === player.id);
      if (stock) {
        stock.sharePrice = Math.max(12, Math.round(stock.sharePrice * 0.82));
      }

      if (player.id === state.currentPlayerId) {
        state.news = [
          {
            id: `audit_${state.time.tick}_${player.id}`,
            headline: `SKANDAL PODATKOWY! Kontrola skarbowa uderza w ${player.companyName}`,
            brief: `Wykryto operacje z szarej strefy! Nałożono karę ${penalty.toLocaleString('pl-PL')} zł, a kurs akcji spadł o 18%.`,
            fullText: `Organy nadzoru ujawniły nieprawidłowości celne i optymalizacyjne w koncernie ${player.companyName}. Inwestorzy masowo wyprzedają akcje.`,
            analysis: 'Utrzymuj niski Wskaźnik Ryzyka Kontroli lub inwestuj w Posterunki Policji (Kontrwywiad) oraz Biuro Lobbingu.',
            hints: ['Unikaj kumulowania powyżej 40% Ryzyka Kontroli bez ochrony lobbystów.'],
            type: 'negative' as const,
            dateLabel: formatGameDate(state.time),
            tick: state.time.tick,
            read: false,
          },
          ...state.news,
        ].slice(0, 35);
      }
    }
  }

  // 3. Wypłata dywidend giełdowych co 5 cykli (ograniczona do max 22% zysków emitenta)
  if (state.time.tick % 5 !== 0) return;
  for (const stock of state.stocks) {
    if (stock.dividendPerShareTick <= 0) continue;
    const issuer = state.players.find((p) => p.id === stock.companyId);
    if (!issuer || issuer.cash < 50_000) continue;

    const maxCycleDividendPool = Math.max(
      0,
      Math.round((Math.max(0, issuer.cashFlowPerMin) / 60) * 5 * 0.22)
    );
    if (maxCycleDividendPool <= 0) continue;

    const externalHolders = Object.entries(stock.holdings).filter(
      ([holderId, stakePct]) => holderId !== stock.companyId && stakePct > 0
    );
    const totalRequested = externalHolders.reduce(
      (sum, [, stakePct]) => sum + Math.round(stock.dividendPerShareTick * stakePct * 5),
      0
    );
    const scale =
      totalRequested > maxCycleDividendPool && totalRequested > 0
        ? maxCycleDividendPool / totalRequested
        : 1;

    for (const [holderId, stakePct] of externalHolders) {
      const holder = state.players.find((p) => p.id === holderId);
      if (!holder) continue;
      const dividendPayout = Math.round(stock.dividendPerShareTick * stakePct * 5 * scale);
      if (dividendPayout > 0 && issuer.cash >= dividendPayout) {
        issuer.cash -= dividendPayout;
        holder.cash += dividendPayout;
        stock.totalDividendsPaid += dividendPayout;
        holder.lastTickRevenueByCategory['Dywidendy z Akcji'] =
          (holder.lastTickRevenueByCategory['Dywidendy z Akcji'] ?? 0) + dividendPayout;
      }
    }
  }
}
