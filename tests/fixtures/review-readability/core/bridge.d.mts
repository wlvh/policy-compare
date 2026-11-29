import type {Budget} from '../../../../packages/compare-core/options';
import type {CompareResultV2, DocInput} from '../../../../packages/contracts/index';

export const DEFAULT_BUDGET: Readonly<Budget>;
export function loadWasm(path: string | URL): Promise<{module: WebAssembly.Module; sha256: string}>;
export function compareDocs(
  moduleOrPath: WebAssembly.Module | string | URL,
  leftDoc: DocInput,
  rightDoc: DocInput,
  budget?: Readonly<Budget>,
  hooks?: {phase?: (phase: number) => void; check?: () => void},
): Promise<CompareResultV2>;
