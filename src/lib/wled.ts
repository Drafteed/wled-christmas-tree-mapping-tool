import type {MappingRowValues} from './mapping';
import {isLedMapping} from './mapping';

async function request(ip: string, path: string, options?: RequestInit): Promise<Response> {
  const response = await fetch(`http://${ip}${path}`, options);
  if (!response.ok) throw new Error(`WLED request failed: ${response.status}`);
  return response;
}

export async function fetchMapping(ip: string) {
  const response = await request(ip, '/ledmap.json', {cache: 'no-store'});
  const data: unknown = await response.json();
  return isLedMapping(data) ? data : null;
}

export async function fetchLedOutputs(ip: string) {
  const response = await request(ip, '/json/cfg', {cache: 'no-store'});
  const data = await response.json();
  const outputs: {start: number; len: number}[] = data?.hw?.led?.ins;
  if (
    !Array.isArray(outputs) ||
    outputs.length === 0 ||
    outputs.some(
      (output) =>
        !Number.isInteger(output.start) || output.start < 0 || !Number.isInteger(output.len) || output.len < 0,
    )
  ) {
    throw new Error('Invalid LED output configuration');
  }
  return {
    count: outputs.reduce((count, output) => count + output.len, 0),
    length: outputs.reduce((length, output) => Math.max(length, output.start + output.len), 0),
  };
}

export async function uploadMapping(ip: string, mapping: string) {
  const body = new FormData();
  body.append('data', new Blob([mapping], {type: 'text/json'}), '/ledmap.json');
  await request(ip, '/upload', {method: 'POST', body});
}

export async function configureMatrix(ip: string, width: number, height: number) {
  await request(ip, '/settings/2D', {
    method: 'POST',
    body: `SOMP=1&PW=8&PH=8&MPH=1&MPV=1&PB=0&PR=0&PV=0&MPC=1&P0B=0&P0R=0&P0V=0&P0W=${width}&P0H=${height}&P0X=0&P0Y=0&data=`,
  });
}

export async function rebootDevice(ip: string) {
  await request(ip, '/reset');
}

export interface WledSegment {
  id: number;
  start: number;
  stop: number;
  [key: string]: unknown;
}

export type LedRange = [start: number, end: number];

export function centerRanges(rows: MappingRowValues[]): LedRange[] {
  return rows.map((row) => {
    const led =
      Math.round((parseInt(String(row.left), 10) + parseInt(String(row.right), 10)) / 2) +
      parseInt(String(row.offset), 10);
    return [led, led];
  });
}

export function highlightCommand(
  count: number,
  ranges: LedRange[],
  segments: WledSegment[],
  matrix?: {w: number; h: number},
) {
  const area = matrix ? matrix.w * matrix.h : count;
  const bounds = [{start: 0, stop: matrix?.w ?? count, startY: 0, stopY: matrix?.h ?? 1}];
  if (area < count) bounds.push({start: area, stop: count, startY: 0, stopY: 1});

  const seg = bounds.map((bounds, id) => {
    const offset = id === 0 ? 0 : area;
    const length = id === 0 ? area : count - area;
    const i: (number | string)[] = [0, length, '000000'];
    for (const [start, end] of ranges) {
      const first = Math.max(start, offset);
      const last = Math.min(end + 1, offset + length, count);
      if (first < last) i.push(first - offset, last - offset, 'FFFFFF');
    }
    return {
      id,
      ...bounds,
      i,
      on: true,
      bri: 255,
      grp: 1,
      spc: 0,
      of: 0,
      rev: false,
      mi: false,
      rY: false,
      mY: false,
      tp: false,
    };
  });
  return {
    on: true,
    bri: 255,
    ledmap: 9, // Bypass mapping; segment bounds still need to cover all physical LED addresses.
    seg: [...seg, ...segments.filter(({id}) => id >= bounds.length).map(({id}) => ({id, stop: 0}))],
  };
}

export function testCommand(segments?: WledSegment[], previewSegmentCount = 0) {
  const restored = segments?.map((segment) =>
    segment.id === 0 ? {...segment, fx: 180, pal: 48, frz: false} : segment,
  );
  for (let id = 0; id < previewSegmentCount; id++) {
    if (!segments?.some((segment) => segment.id === id)) restored?.push({id, start: 0, stop: 0});
  }
  return {
    on: true,
    bri: 255,
    ledmap: 0,
    seg: restored ?? {fx: 180, pal: 48, frz: false},
  };
}
