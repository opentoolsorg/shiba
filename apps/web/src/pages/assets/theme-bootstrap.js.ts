import { stripTypeScriptTypes } from 'node:module';
import source from '../../../browser/theme-bootstrap.ts?raw';

export const GET = () =>
  new Response(stripTypeScriptTypes(source), { headers: { 'content-type': 'text/javascript' } });
