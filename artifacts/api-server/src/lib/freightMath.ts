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

export function getRoadDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(lat2 - lat1);
  const dLng = radians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLng / 2) ** 2;
  const straightLineKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.max(1, straightLineKm * 1.2);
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
