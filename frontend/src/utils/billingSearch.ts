interface BillingScope {
  buildingId?: number;
  period?: string;
}

export function readBillingSearch(search: URLSearchParams): BillingScope {
  const building = search.get('buildingId') ?? '';
  const period = search.get('period') ?? '';
  const id = Number(building);

  return {
    buildingId: /^[1-9]\d*$/.test(building) && id <= 2147483647 ? id : undefined,
    period: /^\d{4}-(0[1-9]|1[0-2])$/.test(period) && !period.startsWith('0000') ? period : undefined,
  };
}

export function billingSearch({ buildingId, period }: BillingScope): URLSearchParams {
  const search = new URLSearchParams();
  if (buildingId !== undefined) search.set('buildingId', String(buildingId));
  if (period) search.set('period', period);
  return search;
}
