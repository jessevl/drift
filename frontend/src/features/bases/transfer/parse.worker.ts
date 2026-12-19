/**
 * @file parse.worker.ts
 * @description Web worker of the import: holds the file and runs the import session (reading sheets, profiling columns, planning rows) off the main thread, so a 50 MB workbook never freezes the tab.
 * Used by: the import client (importClient.ts).
 */
import { dispatch, type CallMessage, type ReplyMessage } from './importProtocol';
import { ImportSession } from './session';

const session = new ImportSession();
const reply = (message: ReplyMessage) => self.postMessage(message);

self.onmessage = (event: MessageEvent<CallMessage>) => {
  const call = event.data;
  try {
    const result = dispatch(session, call, (stage, done, total) => reply({ id: call.id, progress: { stage, done, total } }));
    reply({ id: call.id, result });
  } catch (error) {
    reply({ id: call.id, error: error instanceof Error ? error.message : 'The file could not be read' });
  }
};
