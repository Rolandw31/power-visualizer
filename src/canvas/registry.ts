/** React Flow node/edge type registries (kept out of component files so fast refresh works). */
import { PinNode, PowerNode } from './nodes';
import { WireEdge } from './WireEdge';

export const nodeTypes = { power: PowerNode, pin: PinNode };
export const edgeTypes = { wire: WireEdge };
