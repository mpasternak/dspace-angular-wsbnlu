import { readFileSync } from 'node:fs';

import { TranslateLoader } from '@ngx-translate/core';
import {
  Observable,
  of,
} from 'rxjs';

/**
 * Parsed language files, shared by all requests of this server process. The files are
 * immutable once built (their names contain a content hash).
 */
const parsedTranslations = new Map<string, any>();

/**
 * A TranslateLoader for ngx-translate to read the (pre-compiled) json language files server-side.
 *
 * The messages are not copied into the TransferState: that would add the whole language file
 * (~300 kB) to every server-rendered page. Instead the server adds a preload link for the hashed
 * language file, so the browser downloads it in parallel with the scripts and can cache it, and
 * the browser app waits for it before it renders (see BrowserInitService).
 */
export class TranslateServerLoader implements TranslateLoader {

  constructor(
    protected document?: Document,
    protected prefix: string = 'dist/assets/i18n/',
    protected suffix: string = '.json',
    protected browserPrefix: string = 'assets/i18n/',
  ) {
  }

  /**
   * Return the i18n messages for a given language
   *
   * @param lang the language code
   */
  public getTranslation(lang: string): Observable<any> {
    const translationHash: string = (process.env.languageHashes as any)[lang + '.json5'];
    const fileName = `${lang}.${translationHash}${this.suffix}`;
    const path = `${this.prefix}${fileName}`;
    let messages = parsedTranslations.get(path);
    if (messages === undefined) {
      messages = JSON.parse(readFileSync(path, 'utf8'));
      parsedTranslations.set(path, messages);
    }
    this.addPreloadLink(`${this.browserPrefix}${fileName}`);
    return of(messages);
  }

  /**
   * Let the browser start downloading the language file as soon as it parses the page head.
   * `crossorigin="use-credentials"` matches the credentials mode of the HttpClient request the
   * browser loader sends for it (XsrfInterceptor sets `withCredentials` on every request),
   * otherwise the browser would not reuse the preloaded response and download the file again.
   *
   * @param href the url of the hashed language file, relative to the base href
   */
  protected addPreloadLink(href: string): void {
    const head = this.document?.head;
    if (!head || head.querySelector(`link[rel="preload"][href="${href}"]`)) {
      return;
    }
    const link = this.document.createElement('link');
    link.setAttribute('rel', 'preload');
    link.setAttribute('as', 'fetch');
    link.setAttribute('crossorigin', 'use-credentials');
    link.setAttribute('href', href);
    head.appendChild(link);
  }
}
