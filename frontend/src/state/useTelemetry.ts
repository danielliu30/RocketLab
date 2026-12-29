/** Single owner of dashboard data. A request-sequence counter discards stale
 * responses so an out-of-order refresh can't clobber newer state. */

import { useCallback, useEffect, useReducer, useRef } from 'react';

import { api, ApiError } from '../api/client';
import type { Status, Telemetry, TelemetryCreate, TelemetryPage } from '../api/types';
import { nextSort, type SortDir, type SortKey } from '../utils/sort';

interface Filters {
  satelliteId: string;
  status: Status | null;
}

interface State {
  items: Telemetry[];
  total: number;
  page: number;
  pageSize: number;
  filters: Filters;
  sortKey: SortKey;
  sortDir: SortDir;
  loading: boolean;
  error: string | null;
  submitting: boolean;
}

type Action =
  | { type: 'request' }
  | { type: 'loaded'; data: TelemetryPage }
  | { type: 'failed'; error: string }
  | { type: 'filters'; filters: Filters }
  | { type: 'page'; page: number }
  | { type: 'sort'; key: SortKey }
  | { type: 'submitting'; submitting: boolean };

const PAGE_SIZE = 10;

const initial: State = {
  items: [],
  total: 0,
  page: 1,
  pageSize: PAGE_SIZE,
  filters: { satelliteId: '', status: null },
  sortKey: 'timestamp',
  sortDir: 'desc',
  loading: true,
  error: null,
  submitting: false,
};

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'request':
      return { ...state, loading: true, error: null };
    case 'loaded': {
      // A delete/shrinking total can strand the current page — clamping here
      // changes state.page, which re-triggers refresh for the in-range page.
      const maxPage = Math.max(1, Math.ceil(action.data.total / state.pageSize));
      return {
        ...state,
        loading: false,
        items: action.data.items,
        total: action.data.total,
        page: Math.min(action.data.page, maxPage),
        error: null,
      };
    }
    case 'failed':
      return { ...state, loading: false, submitting: false, error: action.error };
    case 'filters':
      return { ...state, filters: action.filters, page: 1 };
    case 'page':
      return { ...state, page: action.page };
    case 'sort': {
      const next = nextSort(state.sortKey, state.sortDir, action.key);
      return { ...state, sortKey: next.key, sortDir: next.dir };
    }
    case 'submitting':
      return {
        ...state,
        submitting: action.submitting,
        error: action.submitting ? null : state.error,
      };
    default:
      return state;
  }
}

function message(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Something went wrong. Try again.';
}

export function useTelemetry() {
  const [state, dispatch] = useReducer(reducer, initial);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const n = ++seq.current;
    dispatch({ type: 'request' });
    try {
      const data = await api.listTelemetry({
        satelliteId: state.filters.satelliteId.trim() || undefined,
        status: state.filters.status ?? undefined,
        sort: `${state.sortDir === 'desc' ? '-' : ''}${state.sortKey}`,
        page: state.page,
        page_size: state.pageSize,
      });
      if (n === seq.current) dispatch({ type: 'loaded', data });
    } catch (err) {
      if (n === seq.current) dispatch({ type: 'failed', error: message(err) });
    }
  }, [state.filters, state.sortKey, state.sortDir, state.page, state.pageSize]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setFilters = useCallback((filters: Filters) => dispatch({ type: 'filters', filters }), []);
  const setPage = useCallback((page: number) => dispatch({ type: 'page', page }), []);
  const setSort = useCallback((key: SortKey) => dispatch({ type: 'sort', key }), []);

  const addEntry = useCallback(
    async (payload: TelemetryCreate) => {
      dispatch({ type: 'submitting', submitting: true });
      try {
        await api.createTelemetry(payload);
        dispatch({ type: 'submitting', submitting: false });
        await refresh();
        return null;
      } catch (err) {
        dispatch({ type: 'failed', error: message(err) });
        return message(err);
      }
    },
    [refresh],
  );

  const uploadCsv = useCallback(
    async (csv: string) => {
      dispatch({ type: 'submitting', submitting: true });
      try {
        const result = await api.uploadCsv(csv);
        dispatch({ type: 'submitting', submitting: false });
        await refresh();
        return result;
      } catch (err) {
        dispatch({ type: 'failed', error: message(err) });
        return { error: message(err) };
      }
    },
    [refresh],
  );

  const removeEntry = useCallback(
    async (id: string) => {
      dispatch({ type: 'request' });
      try {
        await api.deleteTelemetry(id);
        await refresh();
      } catch (err) {
        dispatch({ type: 'failed', error: message(err) });
      }
    },
    [refresh],
  );

  // Rows arrive already ordered — sorting happens in the API query.
  const sorted = state.items;

  return { state, sorted, refresh, setFilters, setPage, setSort, addEntry, uploadCsv, removeEntry };
}
