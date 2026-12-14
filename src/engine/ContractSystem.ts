import { formatGameDate } from '../utils/formatters';
import { getCurrentLanguage } from '../i18n';
import { BUILDING_DEFINITIONS } from '../data/buildings';
import { RESOURCE_DEFINITIONS } from '../data/resources';
import { hasActiveEmbargo } from './CoalitionSystem';
import { getPowerPlantFuelSpec } from './BuildingSystem';
import { getResourcePrice } from './EconomyEngine';
import {
  addPlotWarehouseStock,
  canTransportGoodsBetweenPlots,
  consumeReachableWarehouseStock,
  getCargoTransportModeBetweenPlayers,
  getPlayerUnifiedResourceStock,
  getPlayerUnlocatedStock,
} from './TransportSystem';
import type { B2BContract, CashTransferRecord, GameState, Player, ResourceType } from './types';

function pushContractNotif(
  state: GameState,
  title: string,
  message: string,
  severity: 'info' | 'success' | 'warning' | 'danger'
): void {
  state.notifications = [
    {
      id: `ctr_notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      message,
      severity,
      tick: state.time.tick,
    },
    ...state.notifications,
  ].slice(0, 6);
}

export interface B2BFuelReceipt {
  contractId: string;
  buyerId: string;
  resource: ResourceType;
  remainingQty: number;
  arrivalPlotId: string;
  fromPlotId: string;
  mode: 'road' | 'sea' | 'air';
}

export interface ProposeContractOptions {
  kind?: 'recurring' | 'spot' | 'barter' | 'standing';
  barterResource?: ResourceType;
  barterQtyPerTick?: number;
  openListing?: boolean;
}

export function proposeB2BContract(
  state: GameState,
  proposer: Player,
  partnerId: string,
  resource: ResourceType,
  quantityPerTick: number,
  pricePerUnit: number,
  durationTicks: number,
  isSelling: boolean,
  opts: ProposeContractOptions = {}
): { ok: boolean; contract?: B2BContract; error?: string } {
  const en = getCurrentLanguage() === 'en';
  const resDef = RESOURCE_DEFINITIONS[resource];
  if (!resDef || resDef.tradeable === false) {
    return {
      ok: false,
      error: en
        ? 'This utility/waste stream cannot be traded on the B2B exchange.'
        : 'Tego medium/odpadu nie można obracać na giełdzie B2B.',
    };
  }

  const kind = opts.kind ?? 'recurring';
  const effectiveDuration =
    kind === 'spot' ? 1 : kind === 'standing' ? 999_999 : durationTicks;
  if (quantityPerTick <= 0 || effectiveDuration <= 0) {
    return {
      ok: false,
      error: en
        ? 'Quantity and contract duration must be positive.'
        : 'Ilość i czas trwania kontraktu muszą być dodatnie.',
    };
  }
  if (kind !== 'barter' && pricePerUnit <= 0) {
    return {
      ok: false,
      error: en ? 'Unit price must be positive.' : 'Cena jednostkowa musi być dodatnia.',
    };
  }
  if (kind === 'barter' && (!opts.barterResource || (opts.barterQtyPerTick ?? 0) <= 0)) {
    return {
      ok: false,
      error: en
        ? 'For barter trade, choose a second resource and quantity.'
        : 'Dla wymiany barterowej wybierz drugi surowiec oraz ilość.',
    };
  }

  const isOpenListing = Boolean(opts.openListing || partnerId === 'OPEN');

  if (isOpenListing) {
    const contract: B2BContract = {
      id: `ctr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      sellerId: isSelling ? proposer.id : '',
      buyerId: isSelling ? '' : proposer.id,
      sellerName: isSelling ? proposer.companyName : en ? 'Open buy order' : 'Otwarte zlecenie kupna',
      buyerName: isSelling ? (en ? 'Open sell offer' : 'Otwarta oferta sprzedaży') : proposer.companyName,
      proposerId: proposer.id,
      createdTick: state.time.tick,
      resource,
      quantityPerTick,
      pricePerUnit: kind === 'barter' ? 0 : pricePerUnit,
      durationTicks: effectiveDuration,
      remainingTicks: effectiveDuration,
      status: 'open_listing',
      totalValueDelivered: 0,
      kind,
      barterResource: opts.barterResource,
      barterQtyPerTick: opts.barterQtyPerTick,
      listingSide: isSelling ? 'sell' : 'buy',
    };
    state.contracts.push(contract);
    return { ok: true, contract };
  }

  const partner = state.players.find((p) => p.id === partnerId);
  if (!partner || partner.id === proposer.id) {
    return {
      ok: false,
      error: en ? 'Select a valid business partner.' : 'Wybierz poprawnego partnera biznesowego.',
    };
  }
  if (hasActiveEmbargo(state, proposer.id, partner.id)) {
    return {
      ok: false,
      error: en
        ? 'An active trade embargo blocks contracts with this company.'
        : 'Aktywne embargo handlowe uniemożliwia zawarcie kontraktu z tą firmą.',
    };
  }

  const seller = isSelling ? proposer : partner;
  const buyer = isSelling ? partner : proposer;

  const initialStatus: B2BContract['status'] = partner.isAI
    ? evaluateAIContractAcceptance(
        state,
        partner,
        resource,
        pricePerUnit,
        quantityPerTick,
        isSelling,
        kind,
        opts.barterResource,
        opts.barterQtyPerTick
      )
    : 'pending';

  const contract: B2BContract = {
    id: `ctr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    sellerId: seller.id,
    buyerId: buyer.id,
    sellerName: seller.companyName,
    buyerName: buyer.companyName,
    proposerId: proposer.id,
    responderId: partner.id,
    createdTick: state.time.tick,
    resource,
    quantityPerTick,
    pricePerUnit: kind === 'barter' ? 0 : pricePerUnit,
    durationTicks: effectiveDuration,
    remainingTicks: effectiveDuration,
    status: initialStatus,
    totalValueDelivered: 0,
    kind,
    barterResource: opts.barterResource,
    barterQtyPerTick: opts.barterQtyPerTick,
  };

  if (contract.status === 'active' && kind === 'spot') {
    const settlement = executeContractSettlement(state, contract, seller, buyer);
    if (!settlement.settled) {
      return {
        ok: false,
        error:
          contract.blockedReason ??
          (en
            ? 'Partner or sender lacks the required stock/cash for this spot trade.'
            : 'Partner lub nadawca nie posiada jeszcze wymaganego zapasu/gotówki na transakcję spot.'),
      };
    }
    contract.status = 'completed';
    contract.remainingTicks = 0;
  }

  if (contract.status === 'active') {
    const check = getCargoTransportModeBetweenPlayers(state, seller.id, buyer.id, resource);
    contract.transportMode = check.mode;
    contract.blockedReason = check.reachable ? undefined : check.reason;
  }

  state.contracts.push(contract);
  return { ok: true, contract };
}

function getAIResourceConsumptionAndOutput(
  state: GameState,
  ai: Player,
  resource: ResourceType
): { needPerTick: number; ownOutputPerTick: number } {
  let needPerTick = 0;
  let ownOutputPerTick = 0;
  for (const pl of state.plots) {
    if (pl.ownerId !== ai.id || !pl.building || !pl.building.isActive || pl.building.destroyedRuins) continue;
    const def = BUILDING_DEFINITIONS[pl.building.type];
    const eff = Math.max(0.25, (pl.building.efficiency || 65) / 100);
    const inQty = def?.inputs?.[resource] ?? 0;
    if (inQty > 0) needPerTick += inQty * eff;
    const fuelSpec = getPowerPlantFuelSpec(pl.building.type);
    if (fuelSpec && fuelSpec.acceptedResources.includes(resource) && !(def?.inputs?.[resource] ?? 0)) {
      needPerTick += fuelSpec.consumptionPerTick * eff;
    }
    const outQty = pl.building.productionPerTick?.[resource] ?? def?.outputs?.[resource] ?? 0;
    if (outQty > 0) ownOutputPerTick += outQty;
  }
  return { needPerTick, ownOutputPerTick };
}

function evaluateAIContractAcceptance(
  state: GameState,
  ai: Player,
  resource: ResourceType,
  offeredPrice: number,
  quantityPerTick: number,
  playerIsSelling: boolean,
  kind: 'recurring' | 'spot' | 'barter' | 'standing',
  barterResource?: ResourceType,
  barterQtyPerTick?: number
): 'active' | 'cancelled' {
  const mkt = getResourcePrice(state, resource);
  const { needPerTick, ownOutputPerTick } = getAIResourceConsumptionAndOutput(state, ai, resource);
  const currentStock = getPlayerUnifiedResourceStock(ai, resource);

  if (kind === 'barter') {
    if (!barterResource || !barterQtyPerTick || barterQtyPerTick <= 0 || quantityPerTick <= 0) {
      return 'cancelled';
    }
    const wantBarterVal = barterQtyPerTick * getResourcePrice(state, barterResource);
    const giveVal = quantityPerTick * mkt;
    const aiGivesNeed = getAIResourceConsumptionAndOutput(state, ai, barterResource).needPerTick;
    const aiGivesStock = getPlayerUnifiedResourceStock(ai, barterResource);
    const fairValue =
      giveVal > 0 &&
      wantBarterVal > 0 &&
      wantBarterVal <= giveVal * 1.05 &&
      giveVal >= wantBarterVal * 0.9;
    return needPerTick > 0.05 &&
      fairValue &&
      quantityPerTick <= Math.max(2, needPerTick * 2.0) &&
      aiGivesStock >= barterQtyPerTick &&
      (aiGivesNeed <= 0.01 || aiGivesStock > aiGivesNeed * 4)
      ? 'active'
      : 'cancelled';
  }

  if (playerIsSelling) {
    // AI kupuje wyłącznie surowce, których faktycznie potrzebuje (wsad produkcyjny lub paliwo), w rozsądnej ilości i budżecie!
    if (needPerTick <= 0.01) return 'cancelled';
    if (offeredPrice > mkt * 1.06) return 'cancelled';
    const maxUsefulQty = Math.max(2, needPerTick * 1.6);
    if (quantityPerTick > maxUsefulQty) return 'cancelled';
    if (currentStock >= needPerTick * 10 + 12) return 'cancelled';
    const tickCost = offeredPrice * quantityPerTick;
    if (ai.cash < 220_000 + tickCost * 4 || tickCost > Math.max(8_000, ai.cash * 0.04)) {
      return 'cancelled';
    }
    return 'active';
  }

  // AI sprzedaje tylko realną nadwyżkę ponad potrzeby własnych fabryk i elektrowni
  if (offeredPrice < mkt * 0.94) return 'cancelled';
  const hasRealSurplus = ownOutputPerTick > needPerTick + 0.5 || currentStock > needPerTick * 6 + 6;
  return hasRealSurplus ? 'active' : 'cancelled';
}

export function acceptB2BContract(
  state: GameState,
  player: Player,
  contractId: string
): { ok: boolean; error?: string } {
  const c = state.contracts.find((ct) => ct.id === contractId);
  if (!c) return { ok: false, error: 'Nie znaleziono kontraktu.' };

  const en = getCurrentLanguage() === 'en';
  if (c.status === 'open_listing') {
    const ownerId = c.listingSide === 'sell' ? c.sellerId : c.buyerId;
    if (ownerId === player.id) {
      return {
        ok: false,
        error: en ? 'You cannot accept your own market listing.' : 'Nie możesz przyjąć własnej oferty giełdowej.',
      };
    }
    if (hasActiveEmbargo(state, ownerId, player.id)) {
      return {
        ok: false,
        error: en
          ? 'An active trade embargo blocks deals with this issuer.'
          : 'Aktywne embargo blokuje wymianę z wystawcą oferty.',
      };
    }
    if (c.listingSide === 'sell') {
      c.buyerId = player.id;
      c.buyerName = player.companyName;
    } else {
      c.sellerId = player.id;
      c.sellerName = player.companyName;
    }
    c.status = 'active';
  } else {
    if (c.status !== 'pending' && c.status !== 'proposed') {
      return {
        ok: false,
        error: en ? 'Contract is not awaiting approval.' : 'Kontrakt nie oczekuje na akceptację.',
      };
    }
    if (c.sellerId !== player.id && c.buyerId !== player.id) {
      return { ok: false, error: en ? 'This contract does not involve you.' : 'Ten kontrakt Cię nie dotyczy.' };
    }
    if (c.proposerId === player.id || (c.responderId && c.responderId !== player.id)) {
      return {
        ok: false,
        error: en
          ? 'Only the receiving party can approve this B2B offer.'
          : 'Tylko odbiorca oferty może zatwierdzić tę umowę B2B.',
      };
    }
    if (hasActiveEmbargo(state, c.sellerId, c.buyerId)) {
      return {
        ok: false,
        error: en
          ? 'An active embargo blocks activating this contract.'
          : 'Aktywne embargo blokuje aktywację tej umowy.',
      };
    }
    c.status = 'active';
  }

  if (c.kind === 'spot') {
    const seller = state.players.find((p) => p.id === c.sellerId);
    const buyer = state.players.find((p) => p.id === c.buyerId);
    if (!seller || !buyer) return { ok: false, error: en ? 'Missing contract party.' : 'Brak strony kontraktu.' };
    const settlement = executeContractSettlement(state, c, seller, buyer);
    if (!settlement.settled) {
      c.status = 'cancelled';
      return {
        ok: false,
        error:
          c.blockedReason ??
          (en
            ? 'Could not settle spot contract (insufficient stock, cash, or route).'
            : 'Nie udało się rozliczyć kontraktu spot (brak zapasu, gotówki lub trasy).'),
      };
    }
    c.remainingTicks = 0;
    c.status = 'completed';
    if (seller.statsAccum) {
      seller.statsAccum.b2bContractsCompleted = (seller.statsAccum.b2bContractsCompleted ?? 0) + 1;
    }
    if (buyer.statsAccum) {
      buyer.statsAccum.b2bContractsCompleted = (buyer.statsAccum.b2bContractsCompleted ?? 0) + 1;
    }
  } else {
    const check = getCargoTransportModeBetweenPlayers(state, c.sellerId, c.buyerId, c.resource);
    c.transportMode = check.mode;
    c.blockedReason = check.reachable ? undefined : check.reason;
  }

  return { ok: true };
}

export function rejectB2BContract(
  state: GameState,
  player: Player,
  contractId: string
): { ok: boolean; error?: string } {
  const en = getCurrentLanguage() === 'en';
  const c = state.contracts.find((ct) => ct.id === contractId);
  if (!c) return { ok: false, error: en ? 'Contract offer not found.' : 'Nie znaleziono oferty kontraktu.' };
  if (c.status !== 'pending' && c.status !== 'proposed') {
    return {
      ok: false,
      error: en ? 'This offer is no longer awaiting a response.' : 'Ta oferta nie oczekuje już na odpowiedź.',
    };
  }
  if (c.sellerId !== player.id && c.buyerId !== player.id) {
    return { ok: false, error: en ? 'Not authorized to reject this offer.' : 'Brak uprawnień do odrzucenia oferty.' };
  }
  if (c.proposerId === player.id) {
    return {
      ok: false,
      error: en ? 'You can cancel your own offer, not reject it.' : 'Własną ofertę możesz anulować, a nie odrzucić.',
    };
  }
  c.status = 'rejected';
  return { ok: true };
}

export function cancelB2BContract(
  state: GameState,
  player: Player,
  contractId: string
): { ok: boolean; error?: string; wasStanding?: boolean; zeroPenalty?: boolean } {
  const en = getCurrentLanguage() === 'en';
  const c = state.contracts.find((ct) => ct.id === contractId);
  if (!c) return { ok: false, error: en ? 'Contract not found.' : 'Nie znaleziono kontraktu.' };
  if (c.sellerId !== player.id && c.buyerId !== player.id) {
    return { ok: false, error: en ? 'Not authorized to cancel this contract.' : 'Brak uprawnień do zerwania umowy.' };
  }
  const wasActive = c.status === 'active';
  const zeroPenalty = !wasActive || c.kind === 'spot' || c.kind === 'standing';
  if (wasActive && c.kind !== 'spot' && c.kind !== 'standing') {
    const penalty = Math.round(c.quantityPerTick * Math.max(100, c.pricePerUnit) * 2.5);
    player.cash -= penalty;
  }
  c.status = 'cancelled';
  if (wasActive) {
    const rd = RESOURCE_DEFINITIONS[c.resource];
    const rName = rd ? rd.name : c.resource;
    const isSeller = c.sellerId === player.id;
    const actorName = player.companyName;
    const otherName = isSeller ? c.buyerName : c.sellerName;
    pushContractNotif(
      state,
      c.kind === 'standing'
        ? en
          ? '♾️ Standing B2B Order Terminated'
          : '♾️ Wypowiedziano Stałe Zlecenie B2B'
        : en
          ? '📄 B2B Contract Cancelled'
          : '📄 Rozwiązano Kontrakt B2B',
      en
        ? `${actorName} terminated B2B deal (${c.quantityPerTick}/T ${c.resource}) with ${otherName}${c.kind === 'standing' ? ' (0 penalty)' : ''}.`
        : `${actorName} zakończył umowę B2B (${c.quantityPerTick}/T ${rName}) z ${otherName}${c.kind === 'standing' ? ' (0 kary)' : ''}.`,
      'info'
    );
  }
  return { ok: true, wasStanding: c.kind === 'standing', zeroPenalty };
}

export function executeCashTransferB2B(
  state: GameState,
  sender: Player,
  recipientId: string,
  amount: number,
  note?: string
): { ok: boolean; error?: string; record?: CashTransferRecord } {
  const en = getCurrentLanguage() === 'en';
  const recipient = state.players.find((p) => p.id === recipientId && !p.isEliminated);
  if (!recipient || recipient.id === sender.id) {
    return {
      ok: false,
      error: en ? 'Select an active transfer recipient.' : 'Wybierz aktywnego odbiorcę przelewu.',
    };
  }
  const cleanAmount = Math.round(amount);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    return { ok: false, error: en ? 'Transfer amount must be positive.' : 'Kwota przelewu musi być dodatnia.' };
  }
  if (sender.cash < cleanAmount) {
    return {
      ok: false,
      error: en ? 'Insufficient cash to complete this transfer.' : 'Niewystarczająca gotówka na wykonanie przelewu.',
    };
  }

  sender.cash -= cleanAmount;
  recipient.cash += cleanAmount;

  const trimmedNote = note?.trim().slice(0, 64);
  const record: CashTransferRecord = {
    id: `trf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    fromPlayerId: sender.id,
    fromCompanyName: sender.companyName,
    toPlayerId: recipient.id,
    toCompanyName: recipient.companyName,
    amount: cleanAmount,
    note: trimmedNote || undefined,
    tick: state.time.tick,
    dateLabel: formatGameDate(state.time),
  };

  state.cashTransfers = [...(state.cashTransfers ?? []), record].slice(-40);
  return { ok: true, record };
}

function executeContractSettlement(
  state: GameState,
  c: B2BContract,
  seller: Player,
  buyer: Player
): {
  settled: boolean;
  qty: number;
  arrivalPlotId: string;
  fromPlotId: string;
  mode: 'road' | 'sea' | 'air';
} {
  const en = getCurrentLanguage() === 'en';
  if (hasActiveEmbargo(state, seller.id, buyer.id)) {
    c.transportMode = 'blocked';
    c.blockedReason = en ? 'Active trade embargo.' : 'Aktywne embargo handlowe.';
    return { settled: false, qty: 0, arrivalPlotId: '', fromPlotId: '', mode: 'road' };
  }

  const route = getCargoTransportModeBetweenPlayers(state, seller.id, buyer.id, c.resource);
  if (!route.reachable || route.mode === 'blocked') {
    c.transportMode = 'blocked';
    c.blockedReason =
      route.reason ??
      (en
        ? 'Water severs the link — build a Road Bridge, Freight Port, or Cargo Airport.'
        : 'Woda odcina połączenie — zbuduj Most Drogowy, Port lub Lotnisko Cargo.');
    return { settled: false, qty: 0, arrivalPlotId: '', fromPlotId: '', mode: 'road' };
  }

  c.transportMode = route.mode;
  c.blockedReason = undefined;
  const arrivalPlot = state.plots.find((p) => p.id === route.toPlotId);
  const departurePlot = state.plots.find((p) => p.id === route.fromPlotId);
  if (!arrivalPlot || !departurePlot) {
    return { settled: false, qty: 0, arrivalPlotId: '', fromPlotId: '', mode: 'road' };
  }

  if (c.kind === 'barter' && c.barterResource && (c.barterQtyPerTick ?? 0) > 0) {
    const sellerStock = getPlayerUnifiedResourceStock(seller, c.resource);
    const buyerStock = getPlayerUnifiedResourceStock(buyer, c.barterResource);
    const giveRatio = Math.min(sellerStock / c.quantityPerTick, buyerStock / (c.barterQtyPerTick ?? 1), 1);
    if (giveRatio <= 0.01) {
      c.blockedReason = en
        ? 'Insufficient barter stock on seller or buyer side.'
        : 'Brak wystarczającego towaru do wymiany barterowej po jednej ze stron.';
      return { settled: false, qty: 0, arrivalPlotId: '', fromPlotId: '', mode: 'road' };
    }
    const qtyA = Number((c.quantityPerTick * giveRatio).toFixed(2));
    const qtyB = Number(((c.barterQtyPerTick ?? 1) * giveRatio).toFixed(2));

    consumeReachableWarehouseStock(state, seller, arrivalPlot, c.resource, qtyA, buyer.id);
    addPlotWarehouseStock(buyer, arrivalPlot.id, c.resource, qtyA);

    consumeReachableWarehouseStock(state, buyer, departurePlot, c.barterResource, qtyB, seller.id);
    addPlotWarehouseStock(seller, departurePlot.id, c.barterResource, qtyB);

    c.totalValueDelivered += Math.round(qtyA * getResourcePrice(state, c.resource));
    if (!state.b2bRoutes) state.b2bRoutes = [];
    state.b2bRoutes.push({
      contractId: c.id,
      fromPlotId: route.fromPlotId,
      toPlotId: route.toPlotId,
      resource: c.resource,
      mode: route.mode,
      ownerId: seller.id,
    });
    return { settled: true, qty: qtyA, arrivalPlotId: arrivalPlot.id, fromPlotId: departurePlot.id, mode: route.mode };
  }

  // Wyłącznie realny, fizyczny towar znajdujący się w magazynach (zlokalizowanych + nieprzypisanej puli) lub w składowiskach budynków
  let reachableWarehouseStock = 0;
  if (seller.stockLocations) {
    for (const [locId, map] of Object.entries(seller.stockLocations)) {
      const amt = map[c.resource] ?? 0;
      if (amt <= 0.001) continue;
      const locPlot = state.plots.find((p) => p.id === locId);
      if (locPlot && canTransportGoodsBetweenPlots(state, locPlot, arrivalPlot, seller.id, buyer.id).reachable) {
        reachableWarehouseStock += amt;
      }
    }
  }
  const unlocatedStock = getPlayerUnlocatedStock(seller, c.resource);
  reachableWarehouseStock += unlocatedStock;

  const reachableBuildingStoragePlots = state.plots.filter(
    (p) =>
      p.ownerId === seller.id &&
      p.building?.isActive &&
      !p.building.destroyedRuins &&
      (p.building.storage[c.resource] ?? 0) > 0.001 &&
      canTransportGoodsBetweenPlots(state, p, arrivalPlot, seller.id, buyer.id).reachable
  );
  const reachableBuildingStorage = reachableBuildingStoragePlots.reduce(
    (sum, p) => sum + (p.building?.storage[c.resource] ?? 0),
    0
  );

  const maxAvailable = reachableWarehouseStock + reachableBuildingStorage;
  let deliverable = Number(Math.min(c.quantityPerTick, maxAvailable).toFixed(2));
  if (deliverable <= 0.001) {
    const rd = RESOURCE_DEFINITIONS[c.resource];
    c.blockedReason = en
      ? `Seller has no ${c.resource} in warehouse stockpile.`
      : `Sprzedawca nie ma ${rd?.genitiveName ?? c.resource} w magazynach.`;
    return { settled: false, qty: 0, arrivalPlotId: '', fromPlotId: '', mode: 'road' };
  }

  let value = Math.round(deliverable * c.pricePerUnit);
  if (buyer.cash < value) {
    const affordableQty = Math.floor((buyer.cash / Math.max(1, c.pricePerUnit)) * 100) / 100;
    if (affordableQty >= 1) {
      deliverable = Math.min(deliverable, affordableQty);
      value = Math.round(deliverable * c.pricePerUnit);
    } else {
      c.blockedReason = en
        ? `Buyer lacks cash (${Math.round(value)} required).`
        : `Kupujący nie ma wystarczającej gotówki (${Math.round(value)} wymagane).`;
      return { settled: false, qty: 0, arrivalPlotId: '', fromPlotId: '', mode: 'road' };
    }
  }

  if (deliverable > 0 && buyer.cash >= value) {
    let remainingToDeduct = deliverable;
    const taken = consumeReachableWarehouseStock(state, seller, arrivalPlot, c.resource, remainingToDeduct, buyer.id);
    remainingToDeduct = Math.max(0, Number((remainingToDeduct - taken.consumed).toFixed(2)));

    for (const bp of reachableBuildingStoragePlots) {
      if (remainingToDeduct <= 0.001 || !bp.building) break;
      const avail = bp.building.storage[c.resource] ?? 0;
      const take = Math.min(avail, remainingToDeduct);
      if (take > 0) {
        bp.building.storage[c.resource] = Math.max(0, Number((avail - take).toFixed(2)));
        remainingToDeduct = Math.max(0, Number((remainingToDeduct - take).toFixed(2)));
      }
    }

    const actuallyDelivered = Number((deliverable - remainingToDeduct).toFixed(2));
    if (actuallyDelivered <= 0.001) {
      c.blockedReason = en
        ? 'No deliverable stock along reachable routes.'
        : 'Brak towaru osiągalnego po aktywnych trasach dostaw.';
      return { settled: false, qty: 0, arrivalPlotId: '', fromPlotId: '', mode: 'road' };
    }
    const settledValue = Math.round(actuallyDelivered * c.pricePerUnit);
    addPlotWarehouseStock(buyer, arrivalPlot.id, c.resource, actuallyDelivered);
    buyer.cash -= settledValue;
    seller.cash += settledValue;
    c.totalValueDelivered += settledValue;
    if (!state.b2bRoutes) state.b2bRoutes = [];
    state.b2bRoutes.push({
      contractId: c.id,
      fromPlotId: route.fromPlotId,
      toPlotId: route.toPlotId,
      resource: c.resource,
      mode: route.mode,
      ownerId: seller.id,
    });
    return {
      settled: true,
      qty: actuallyDelivered,
      arrivalPlotId: arrivalPlot.id,
      fromPlotId: departurePlot.id,
      mode: route.mode,
    };
  }
  return { settled: false, qty: 0, arrivalPlotId: '', fromPlotId: '', mode: 'road' };
}

export function processContractsTick(state: GameState): B2BFuelReceipt[] {
  state.b2bRoutes = [];
  const receipts: B2BFuelReceipt[] = [];
  const en = getCurrentLanguage() === 'en';

  for (const c of state.contracts) {
    if (c.status !== 'active') continue;
    const seller = state.players.find((p) => p.id === c.sellerId);
    const buyer = state.players.find((p) => p.id === c.buyerId);
    if (!seller || !buyer || seller.isEliminated || buyer.isEliminated) {
      c.status = 'cancelled';
      continue;
    }

    const res = executeContractSettlement(state, c, seller, buyer);
    if (res.settled && res.qty > 0) {
      c.missedTicks = 0;
      c.blockedReason = undefined;
      receipts.push({
        contractId: c.id,
        buyerId: buyer.id,
        resource: c.resource,
        remainingQty: res.qty,
        arrivalPlotId: res.arrivalPlotId,
        fromPlotId: res.fromPlotId,
        mode: res.mode,
      });

      if (c.kind !== 'standing') {
        c.remainingTicks -= 1;
        if (c.remainingTicks <= 0) {
          c.status = 'completed';
          if (seller.statsAccum) {
            seller.statsAccum.b2bContractsCompleted = (seller.statsAccum.b2bContractsCompleted ?? 0) + 1;
          }
          if (buyer.statsAccum) {
            buyer.statsAccum.b2bContractsCompleted = (buyer.statsAccum.b2bContractsCompleted ?? 0) + 1;
          }
        }
      }
    } else {
      c.missedTicks = (c.missedTicks ?? 0) + 1;
      c.lastMissedTick = state.time.tick;
      const reasonText =
        c.blockedReason ??
        (en ? 'Delivery conditions not met.' : 'Warunki realizacji dostawy nie zostały spełnione.');
      c.blockedReason = reasonText;

      if (c.missedTicks === 1 && (!seller.isAI || !buyer.isAI)) {
        pushContractNotif(
          state,
          en ? '⚠️ B2B Delivery Paused' : '⚠️ Wstrzymano dostawę B2B',
          en
            ? `${c.sellerName} → ${c.buyerName} (${c.resource}): ${reasonText}`
            : `${c.sellerName} → ${c.buyerName} (${RESOURCE_DEFINITIONS[c.resource]?.name ?? c.resource}): ${reasonText}`,
          'warning'
        );
      }
      if (c.missedTicks >= 6) {
        c.status = 'cancelled';
        if (!seller.isAI || !buyer.isAI) {
          pushContractNotif(
            state,
            en ? '❌ B2B Contract Auto-Cancelled' : '❌ Kontrakt B2B wygasł automatycznie',
            en
              ? `${c.sellerName} → ${c.buyerName} (${c.resource}) cancelled after 6 consecutive missed cycles: ${reasonText}`
              : `${c.sellerName} → ${c.buyerName} (${RESOURCE_DEFINITIONS[c.resource]?.name ?? c.resource}) anulowany po 6 niewykonanych cyklach: ${reasonText}`,
            'danger'
          );
        }
      }
    }
  }

  // Przytnij stare zakończone/anulowane kontrakty, aby tablica nie rosła bez limitu w długich meczach i syncu MP
  if (state.contracts.length > 40) {
    const live = state.contracts.filter(
      (c) => c.status === 'active' || c.status === 'pending' || c.status === 'open_listing'
    );
    const archived = state.contracts
      .filter((c) => c.status !== 'active' && c.status !== 'pending' && c.status !== 'open_listing')
      .slice(-15);
    state.contracts = [...live, ...archived];
  }
  return receipts;
}
