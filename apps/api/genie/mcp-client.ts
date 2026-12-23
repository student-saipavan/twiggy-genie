import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';
import type { GenieEvent, GenieTool } from '../../../src/genie-events.js';
import { ApiError } from '../http.js';
import { cartOutput, menuOutput, orderOutput, placeOutput, previewOutput, searchOutput } from '../mcp/schemas.js';

const outputs = {
  search_restaurants: searchOutput, get_menu: menuOutput, add_to_cart: cartOutput, view_cart: cartOutput,
  preview_order: previewOutput, place_order: placeOutput, track_order: orderOutput, cancel_order: orderOutput,
};
const toolError = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
export type ToolResult<Name extends GenieTool> = z.output<(typeof outputs)[Name]>;

export function genieMcp(url: URL, authorization: string, signal: AbortSignal, emit: (event: GenieEvent) => void) {
  const client = new Client({ name: 'twiggy-genie-web', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: authorization }, redirect: 'error' },
    fetch: (input, init) => fetch(input, {
      ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    }),
  });
  let connection: Promise<void> | undefined;
  let nextCall = 0;

  async function call<Name extends GenieTool>(name: Name, args: Record<string, unknown> = {}): Promise<ToolResult<Name>> {
    const id = ++nextCall;
    emit({ type: 'tool', id, name, status: 'running' });
    try {
      await (connection ??= client.connect(transport));
      const response = await client.callTool({ name, arguments: args }, { signal, timeout: 8_000 });
      if (response.isError) {
        const block = response.content.find((entry) => entry.type === 'text');
        const data = block ? parseToolError(block.text) : undefined;
        throw new ApiError(409, data?.error.code ?? 'TOOL_REJECTED', data?.error.message ?? 'Twiggy could not complete that tool request.');
      }
      const data = outputs[name].parse(response.structuredContent) as ToolResult<Name>;
      emit({ type: 'tool', id, name, status: 'done' });
      return data;
    } catch (error) {
      emit({ type: 'tool', id, name, status: 'error', detail: error instanceof ApiError ? error.message : 'Tool unavailable.' });
      throw error;
    }
  }

  return { call, close: () => client.close() };
}

function parseToolError(text: string) {
  try {
    const result = toolError.safeParse(JSON.parse(text));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}
