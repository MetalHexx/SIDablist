import type { DatabaseSync } from 'node:sqlite';
import { beatsPerMinute, type TuneIndexRecord } from '@sidablist/analysis';
import { NTSC_FRAME_INTERVAL_US, PAL_FRAME_INTERVAL_US } from '@sidablist/core';
import type { IndexStore } from './index-store.js';

/** What the index keeps of a scan record: its BPM (to 0.1) and Camelot key, each null when unsure. */
export interface DerivedScan {
  readonly bpm: number | null;
  readonly camelot: string | null;
}

/** `ntsc` is the tune's clock: a record does not carry it, and anything but NTSC plays at the PAL rate. */
export function deriveScan(record: TuneIndexRecord, ntsc: boolean): DerivedScan {
  const { beatGrid } = record;
  let bpm: number | null = null;
  if (
    beatGrid !== null &&
    record.beatConfidence !== 'none' &&
    beatGrid.beatFrames > 0 &&
    record.exactCallsPerFrame > 0
  ) {
    const nominalUs = ntsc ? NTSC_FRAME_INTERVAL_US : PAL_FRAME_INTERVAL_US;
    const exact = beatsPerMinute(beatGrid.beatFrames, nominalUs / record.exactCallsPerFrame, 1);
    bpm = Math.round(exact * 10) / 10;
  }
  const camelot = record.keyConfidence !== 'none' ? record.camelot : null;
  return { bpm, camelot };
}

export interface ScanRecords {
  /** Upserts the record, moves its tune into the BPM and Key nodes and updates its sort keys. */
  putScanRecord(record: TuneIndexRecord): void;
  /** The stored record, or null. A record outlives its tune: it is keyed by hash alone. */
  getScanRecord(sidHash: string, subtune: number): TuneIndexRecord | null;
}

/** Scan records on `db`; `onChange` is called once a put has committed. */
export function createScanRecords(
  db: DatabaseSync,
  index: IndexStore,
  onChange: () => void,
): ScanRecords {
  const selectClock = db.prepare('SELECT clock FROM tunes WHERE sid_hash = ?');
  const upsert = db.prepare(
    `INSERT INTO scan_records (sid_hash, subtune, record_json, bpm, camelot) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (sid_hash, subtune) DO UPDATE SET record_json = excluded.record_json,
       bpm = excluded.bpm, camelot = excluded.camelot`,
  );
  const select = db.prepare(
    'SELECT record_json FROM scan_records WHERE sid_hash = ? AND subtune = ?',
  );

  return {
    putScanRecord(record) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const clock = selectClock.get(record.sidHash)?.['clock'];
        const { bpm, camelot } = deriveScan(record, clock === 'ntsc');
        upsert.run(record.sidHash, record.subtune, JSON.stringify(record), bpm, camelot);
        index.reindex([record.sidHash]);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      onChange();
    },

    getScanRecord(sidHash, subtune) {
      const row = select.get(sidHash, subtune);
      return row === undefined ? null : (JSON.parse(String(row['record_json'])) as TuneIndexRecord);
    },
  };
}
