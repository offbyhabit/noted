import {fetch} from 'expo/fetch';
import {API, type Session, type Transport} from './api';

export const nativeFetch = fetch as unknown as Transport;
export function notedAPI(origin: string, session?: Session) {
  return new API(origin, nativeFetch, session);
}
