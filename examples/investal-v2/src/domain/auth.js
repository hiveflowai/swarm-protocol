// v1 threw httpError(status, message) from the domain; in v2 that is a SwarmError, so the framework
// turns it into the right HTTP status, MCP isError result or voice message.
import { SwarmError } from '@hiveflow/swarm-core';
export const httpError = (status, message) => new SwarmError(status, status === 404 ? 'not_found' : status === 502 ? 'upstream' : 'bad_request', message);
