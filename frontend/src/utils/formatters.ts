/**
 * Utilidades de formato humano, horarios amables para adulto mayor y fechas coherentes.
 */

export function formatHumanTime(raw: string | null | undefined): string {
  const clean = (raw || '').trim();
  if (!clean) return 'Sin horario';
  if (clean.toLowerCase() === 'a demanda') {
    return 'Solo si hay dolor (a demanda)';
  }
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(clean);
  if (!match) {
    return clean;
  }
  const hour24 = Number(match[1]);
  const minutes = match[2];

  if (hour24 === 0) {
    return `12:${minutes} de la noche`;
  }
  if (hour24 < 5) {
    return `${hour24}:${minutes} de la madrugada`;
  }
  if (hour24 < 12) {
    return `${hour24}:${minutes} de la mañana`;
  }
  if (hour24 === 12) {
    return `12:${minutes} del mediodía`;
  }
  const hour12 = hour24 - 12;
  if (hour24 < 19) {
    return `${hour12}:${minutes} de la tarde`;
  }
  return `${hour12}:${minutes} de la noche`;
}

export function formatShortHumanTime(raw: string | null | undefined): string {
  const full = formatHumanTime(raw);
  return full
    .replace(' de la mañana', ' a. m.')
    .replace(' de la madrugada', ' a. m.')
    .replace(' del mediodía', ' m.')
    .replace(' de la tarde', ' p. m.')
    .replace(' de la noche', ' p. m.');
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Sin fecha registrada';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleString('es-BO', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function getTimeGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'Buenos días';
  if (hour >= 12 && hour < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

export function getClientMinutes(date: Date = new Date()): number {
  return date.getHours() * 60 + date.getMinutes();
}
