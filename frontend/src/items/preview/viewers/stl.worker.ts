/**
 * @file stl.worker.ts
 * @description Parses an STL (binary or ASCII) off the main thread: a model of up to 100 MB would freeze the page. Receives the file's bytes and answers with the vertex positions, which are moved, not copied, back to the page.
 * Used by: Model3dViewer (as a module worker).
 */
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  try {
    const geometry = new STLLoader().parse(event.data);
    const positions = geometry.getAttribute('position').array as Float32Array;
    (self as unknown as Worker).postMessage({ positions }, [positions.buffer]);
  } catch (error) {
    (self as unknown as Worker).postMessage({ error: error instanceof Error ? error.message : 'The model cannot be read' });
  }
};
