export type TruckClass = {
  name: string;
  payloadTonnes: number;
  emptyLitresPer100km: number;
  fullLitresPer100km: number;
  minimumFareCents: number;
};

export const DEFAULT_TRUCK_CLASSES: TruckClass[] = [
  { name: "Light", payloadTonnes: 1.5, emptyLitresPer100km: 12, fullLitresPer100km: 15, minimumFareCents: 2000 },
  { name: "Medium", payloadTonnes: 8, emptyLitresPer100km: 22.5, fullLitresPer100km: 27.5, minimumFareCents: 4000 },
  { name: "Heavy rigid", payloadTonnes: 14, emptyLitresPer100km: 27.5, fullLitresPer100km: 35, minimumFareCents: 7000 },
  { name: "Semi/interlink", payloadTonnes: 34, emptyLitresPer100km: 23.5, fullLitresPer100km: 32, minimumFareCents: 12000 },
  { name: "Specialist", payloadTonnes: 14, emptyLitresPer100km: 27.5, fullLitresPer100km: 35, minimumFareCents: 8000 },
];

function straightLineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

// Road distance from the OSRM routing service; if it is unreachable, fall back to
// straight-line distance x 1.25 so shippers can still post loads.
export async function getRoadDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): Promise<number> {
  try {
    return await osrmDistanceKm(lat1, lng1, lat2, lng2);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("No drivable")) throw error;
    return Math.max(1, straightLineKm(lat1, lng1, lat2, lng2) * 1.25);
  }
}

async function osrmDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): Promise<number> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${lng1},${lat1};${lng2},${lat2}?overview=false&steps=false`;
    const response = await fetch(url, { signal: controller.signal, headers: { "User-Agent": "FreightBid/1.0 route quote" } });
    if (!response.ok) throw new Error("Road routing service is unavailable.");
    const result = await response.json() as { code?: string; routes?: Array<{ distance: number }> };
    const meters = result.routes?.[0]?.distance;
    if (result.code !== "Ok" || !Number.isFinite(meters) || (meters ?? 0) <= 0) {
      throw new Error("No drivable road route was found between these locations.");
    }
    return meters! / 1000;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Road routing timed out. Please try the quote again.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function calculateMinimumOffer(input: {
  distanceKm: number;
  weightTonnes: number;
  truckClass: TruckClass;
  dieselCentsPerLitre: number;
  roadFactor: number;
  returnShare: number;
  marginPercent: number;
}): { minimumCents: number; fuelLitres: number; fuelCostCents: number } {
  const { distanceKm: distance, weightTonnes: weight, truckClass: truck, dieselCentsPerLitre, roadFactor, returnShare, marginPercent } = input;
  const loadedRate =
    truck.emptyLitresPer100km +
    (truck.fullLitresPer100km - truck.emptyLitresPer100km) *
      Math.min(weight / truck.payloadTonnes, 1);
  const litres =
    (distance * loadedRate) / 100 +
    (distance * truck.emptyLitresPer100km * returnShare) / 100;
  const fuelCostCents = Math.round(litres * roadFactor * dieselCentsPerLitre);
  const amount = Math.max(truck.minimumFareCents, fuelCostCents * (1 + marginPercent / 100));
  const minimumCents = Math.ceil(amount / 500) * 500;
  return { minimumCents, fuelLitres: Math.round(litres * 10) / 10, fuelCostCents };
}

export function suggestedTruckClass(weightTonnes: number, classes: TruckClass[]): TruckClass | undefined {
  return [...classes]
    .filter((truck) => truck.payloadTonnes >= weightTonnes)
    .sort((a, b) => a.payloadTonnes - b.payloadTonnes)[0];
}

export function riskMultiplier(score: number, completedJobs: number): number {
  if (completedJobs < 5) return 1.5;
  if (score >= 70) return 1;
  if (score >= 50) return 1.5;
  return 2;
}
