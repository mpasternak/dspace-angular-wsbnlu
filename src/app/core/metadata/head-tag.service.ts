import { DOCUMENT } from '@angular/common';
import {
  Inject,
  Injectable,
  PendingTasks,
  Renderer2,
  RendererFactory2,
} from '@angular/core';
import {
  Meta,
  MetaDefinition,
  Title,
} from '@angular/platform-browser';
import {
  ActivatedRoute,
  NavigationEnd,
  Router,
} from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import {
  hasValue,
  isNotEmpty,
} from '@dspace/shared/utils/empty.util';
import {
  createSelector,
  select,
  Store,
} from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import {
  BehaviorSubject,
  combineLatest,
  concat as observableConcat,
  EMPTY,
  Observable,
  of,
} from 'rxjs';
import {
  filter,
  finalize,
  map,
  mergeMap,
  switchMap,
  take,
  timeout,
} from 'rxjs/operators';

import { DSONameService } from '../breadcrumbs/dso-name.service';
import { coreSelector } from '../core.selectors';
import { CoreState } from '../core-state.model';
import { BundleDataService } from '../data/bundle-data.service';
import { AuthorizationDataService } from '../data/feature-authorization/authorization-data.service';
import { FindListOptions } from '../data/find-list-options.model';
import { PaginatedList } from '../data/paginated-list.model';
import { RemoteData } from '../data/remote-data';
import { RootDataService } from '../data/root-data.service';
import { getBitstreamDownloadRoute } from '../router/utils/dso-route.utils';
import { HardRedirectService } from '../services/hard-redirect.service';
import { LinkHeadService } from '../services/link-head.service';
import { Bitstream } from '../shared/bitstream.model';
import { getDownloadableBitstream } from '../shared/bitstream.operators';
import { BitstreamFormat } from '../shared/bitstream-format.model';
import { Bundle } from '../shared/bundle.model';
import { Collection } from '../shared/collection.model';
import { DSpaceObject } from '../shared/dspace-object.model';
import { followLink } from '../shared/follow-link-config.model';
import { Item } from '../shared/item.model';
import {
  getFirstCompletedRemoteData,
  getFirstSucceededRemoteDataPayload,
} from '../shared/operators';
import { URLCombiner } from '../url-combiner/url-combiner';
import {
  AddMetaTagAction,
  ClearMetaTagAction,
} from './meta-tag.actions';
import { MetaTagState } from './meta-tag.reducer';
import { StructuredDataService } from './structured-data.service';

/**
 * The base selector function to select the metaTag section in the store
 */
const metaTagSelector = createSelector(
  coreSelector,
  (state: CoreState) => state.metaTag,
);

/**
 * Selector function to select the tags in use from the MetaTagState
 */
const tagsInUseSelector =
  createSelector(
    metaTagSelector,
    (state: MetaTagState) => state.tagsInUse,
  );

@Injectable({
  providedIn: 'root',
})
export class HeadTagService {

  private currentObject: BehaviorSubject<DSpaceObject> = new BehaviorSubject<DSpaceObject>(undefined);

  /**
   * When generating the citation_pdf_url meta tag for Items with more than one Bitstream (and no primary Bitstream),
   * the first Bitstream to match one of the following MIME types is selected.
   * See {@linkcode getFirstAllowedFormatBitstreamLink}
   * @private
   */
  private readonly CITATION_PDF_URL_MIMETYPES = [
    'application/pdf',                                                          // .pdf
    'application/postscript',                                                   // .ps
    'application/msword',                                                       // .doc
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',  // .docx
    'application/rtf',                                                          // .rtf
    'application/epub+zip',                                                     // .epub
  ];

  /**
   * Maximum time SSR waits for the citation_pdf_url lookup before serializing the page without it.
   * @private
   */
  private readonly CITATION_PDF_URL_SSR_TIMEOUT_MS = 5000;

  /**
   * dc.type values (compared case-insensitively) treated as dissertations, including the
   * COAR/DRIVER thesis types used by this repository.
   * @private
   */
  private readonly DISSERTATION_TYPES = ['thesis', 'masterThesis', 'bachelorThesis', 'doctoralThesis'];

  /**
   * dc.type values (compared case-insensitively) treated as chapters of a book. For these,
   * dc.relation.ispartof is the title of the book, not of a journal, so it is emitted as
   * citation_inbook_title instead of citation_journal_title.
   * @private
   */
  private readonly BOOK_PART_TYPES = ['Book chapter', 'book part', 'bookPart', 'chapter'];

  /**
   * Page range inside a bibliographic citation, e.g. "(s. 129-137)" or "pp. 12–20".
   * Used for book chapters whose page numbers exist only in dc.identifier.citation.
   * @private
   */
  private readonly CITATION_PAGE_RANGE = /\b(?:s|ss|pp?)\.\s*(\d+)\s*[-–—]\s*(\d+)/i;

  /**
   * Institution names used for citation_dissertation_institution when dc.publisher is empty.
   * @private
   */
  private readonly DEFAULT_INSTITUTION_NAME = {
    pl: 'Wyższa Szkoła Biznesu – National-Louis University w Nowym Sączu',
    en: 'Nowy Sacz School of Business – National-Louis University',
  };

  /**
   * Renderer2 instance for DOM manipulation
   */
  private renderer: Renderer2;

  /**
   * Reference to the structured data script element
   */
  private structuredDataScriptElement: HTMLScriptElement;

  constructor(
    protected router: Router,
    protected translate: TranslateService,
    protected meta: Meta,
    protected title: Title,
    protected dsoNameService: DSONameService,
    protected bundleDataService: BundleDataService,
    protected rootService: RootDataService,
    protected store: Store<CoreState>,
    protected hardRedirectService: HardRedirectService,
    protected linkHeadService: LinkHeadService,
    @Inject(APP_CONFIG) protected appConfig: AppConfig,
    protected authorizationService: AuthorizationDataService,
    protected structuredDataService: StructuredDataService,
    protected rendererFactory: RendererFactory2,
    @Inject(DOCUMENT) protected document: Document,
    protected pendingTasks: PendingTasks,
  ) {
    this.renderer = this.rendererFactory.createRenderer(null, null);
  }

  public listenForRouteChange(): void {
    // This never changes, set it only once
    this.setGenerator();

    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.router.routerState.root),
      map((route: ActivatedRoute) => {
        route = this.getCurrentRoute(route);
        return { params: route.params, data: route.data };
      })).subscribe((routeInfo: any) => {
      this.processRouteChange(routeInfo);
    });
  }

  protected processRouteChange(routeInfo: any): void {
    this.clearMetaTags();
    this.clearCanonicalTag();
    this.clearStructuredData();
    this.setCanonicalTag();

    if (hasValue(routeInfo.data.value.dso) && hasValue(routeInfo.data.value.dso.payload)) {
      this.currentObject.next(routeInfo.data.value.dso.payload);
      this.setDSOMetaTags();
    }

    if (routeInfo.data.value.title) {
      const titlePrefix = this.translate.get('repository.title.prefix');
      const title = this.translate.get(routeInfo.data.value.title, routeInfo.data.value);
      combineLatest([titlePrefix, title]).pipe(take(1)).subscribe(([translatedTitlePrefix, translatedTitle]: [string, string]) => {
        this.addMetaTag('title', translatedTitlePrefix + translatedTitle);
        this.title.setTitle(translatedTitlePrefix + translatedTitle);
      });
    }
    if (routeInfo.data.value.description) {
      this.translate.get(routeInfo.data.value.description).pipe(take(1)).subscribe((translatedDescription: string) => {
        this.addMetaTag('description', translatedDescription);
      });
    }
  }

  protected getCurrentRoute(route: ActivatedRoute): ActivatedRoute {
    while (route.firstChild) {
      route = route.firstChild;
    }
    return route;
  }

  protected setDSOMetaTags(): void {

    this.setNoIndexTag();

    this.setTitleTag();
    this.setDescriptionTag();

    this.setCitationTitleTag();
    this.setCitationAuthorTags();
    this.setCitationPublicationDateTag();
    this.setCitationISSNTag();
    this.setCitationISBNTag();

    this.setCitationLanguageTag();
    this.setCitationKeywordsTag();

    this.setCitationAbstractUrlTag();
    this.setCitationDoiTag();
    this.setCitationPdfUrlTag();
    this.setCitationPublisherTag();

    if (this.isDissertation()) {
      this.setCitationDissertationNameTag();
    }

    // Add structured data for SEO
    this.setStructuredData();

    this.setCitationJournalTitleTag();
    this.setCitationVolumeTag();
    this.setCitationIssueTag();
    this.setCitationFirstPageTag();
    this.setCitationLastPageTag();

  }

  /**
   * Add <meta name="robots" content="noindex">  to the <head> if non-discoverable item
   */
  protected setNoIndexTag(): void {
    if (this.currentObject.value instanceof Item && this.currentObject.value.isDiscoverable === false) {
      this.addMetaTag('robots', 'noindex');
    }
  }

  /**
   * Add <meta name="title" ... >  to the <head>
   */
  protected setTitleTag(): void {
    const value = this.dsoNameService.getName(this.currentObject.getValue());
    this.addMetaTag('title', value);
    this.title.setTitle(value);
  }

  /**
   * Add <meta name="description" ... >  to the <head>
   */
  protected setDescriptionTag(): void {
    // TODO: truncate abstract
    const value = this.getMetaTagValue('dc.description.abstract');
    this.addMetaTag('description', value);
  }

  /**
   * Add <meta name="citation_title" ... >  to the <head>
   */
  protected setCitationTitleTag(): void {
    const value = this.getMetaTagValue('dc.title');
    this.addMetaTag('citation_title', value);
  }

  /**
   * Add <meta name="citation_author" ... >  to the <head>
   */
  protected setCitationAuthorTags(): void {
    let values: string[] = this.getMetaTagValues(['dc.author', 'dc.contributor.author', 'dc.creator']);
    if (values.length === 0) {
      // Edited volumes have editors only. Google Scholar skips pages without citation_author,
      // so fall back to the editors, without a trailing role marker such as "(red.)".
      values = this.getMetaTagValues(['dc.contributor.editor'])
        .map((value: string) => value.replace(/\s*\((?:red|eds?)\.?\)\s*$/i, '').trim())
        .filter((value: string) => value.length > 0);
    }
    this.addMetaTags('citation_author', values);
  }

  /**
   * Add <meta name="citation_publication_date" ... >  to the <head>
   */
  protected setCitationPublicationDateTag(): void {
    const value = this.getFirstMetaTagValue(['dc.date.copyright', 'dc.date.issued', 'dc.date.available', 'dc.date.accessioned']);
    this.addMetaTag('citation_publication_date', value);
  }

  /**
   * Add <meta name="citation_issn" ... >  to the <head>
   */
  protected setCitationISSNTag(): void {
    const value = this.getMetaTagValue('dc.identifier.issn');
    this.addMetaTag('citation_issn', value);
  }

  /**
   * Add <meta name="citation_isbn" ... >  to the <head>
   */
  protected setCitationISBNTag(): void {
    const value = this.getMetaTagValue('dc.identifier.isbn');
    this.addMetaTag('citation_isbn', value);
  }

  /**
   * Add <meta name="citation_language" ... >  to the <head>
   */
  protected setCitationLanguageTag(): void {
    const value = this.getFirstMetaTagValue(['dc.language', 'dc.language.iso']);
    this.addMetaTag('citation_language', value);
  }

  /**
   * Add <meta name="citation_dissertation_name" ... >  to the <head>
   */
  protected setCitationDissertationNameTag(): void {
    const value = this.getMetaTagValue('dc.title');
    this.addMetaTag('citation_dissertation_name', value);
  }

  /**
   * Add dc.publisher to the <head>. The tag name depends on the item type.
   */
  protected setCitationPublisherTag(): void {
    const value = this.getMetaTagValue('dc.publisher');
    if (this.isDissertation()) {
      this.addMetaTag('citation_dissertation_institution', value || this.getDefaultInstitutionName());
    } else if (this.isTechReport()) {
      this.addMetaTag('citation_technical_report_institution', value);
    } else {
      this.addMetaTag('citation_publisher', value);
    }
  }

  /**
   * Add <meta name="citation_keywords" ... >  to the <head>
   */
  protected setCitationKeywordsTag(): void {
    const value = this.getMetaTagValuesAndCombine('dc.subject');
    this.addMetaTag('citation_keywords', value);
  }

  /**
   * Add <meta name="citation_abstract_html_url" ... >  to the <head>
   */
  protected setCitationAbstractUrlTag(): void {
    if (this.currentObject.value instanceof Item) {
      const url = new URLCombiner(this.hardRedirectService.getBaseUrl(), this.router.url).toString();
      this.addMetaTag('citation_abstract_html_url', url);
    }
  }

  /**
   * Add <meta name="citation_doi" ... >  to the <head>
   */
  protected setCitationDoiTag(): void {
    if (this.currentObject.value instanceof Item) {
      const doi = this.getMetaTagValue('dc.identifier.doi');
      if (hasValue(doi)) {
        this.addMetaTag('citation_doi', doi);
      }
    }
  }

  /**
   * Add <meta name="citation_journal_title" ... >  to the <head>
   */
  protected setCitationJournalTitleTag(): void {
    const value = this.getFirstMetaTagValue(['dc.relation.ispartof', 'dc.source']);
    this.addMetaTag(this.isBookPart() ? 'citation_inbook_title' : 'citation_journal_title', value);
  }

  /**
   * Add <meta name="citation_volume" ... >  to the <head>
   */
  protected setCitationVolumeTag(): void {
    const value = this.getFirstMetaTagValue(['dc.bibliographicCitation.volume', 'dc.citation.volume']);
    this.addMetaTag('citation_volume', value);
  }

  /**
   * Add <meta name="citation_issue" ... >  to the <head>
   */
  protected setCitationIssueTag(): void {
    const value = this.getFirstMetaTagValue(['dc.bibliographicCitation.issue', 'dc.citation.issue']);
    this.addMetaTag('citation_issue', value);
  }

  /**
   * Add <meta name="citation_firstpage" ... >  to the <head>
   */
  protected setCitationFirstPageTag(): void {
    const value = this.getFirstMetaTagValue(['dc.bibliographicCitation.firstPage', 'dc.citation.spage'])
      ?? this.getBookPartPageFromCitation(1);
    this.addMetaTag('citation_firstpage', value);
  }

  /**
   * Add <meta name="citation_lastpage" ... >  to the <head>
   */
  protected setCitationLastPageTag(): void {
    const value = this.getFirstMetaTagValue(['dc.bibliographicCitation.lastPage', 'dc.citation.epage'])
      ?? this.getBookPartPageFromCitation(2);
    this.addMetaTag('citation_lastpage', value);
  }

  /**
   * Add <meta name="citation_pdf_url" ... >  to the <head>
   */
  protected setCitationPdfUrlTag(): void {
    if (this.currentObject.value instanceof Item) {
      const item = this.currentObject.value as Item;

      // Signal Angular SSR to wait for this async operation before serializing HTML.
      // Without this, citation_pdf_url would be missing from SSR output because the
      // bitstream data fetch completes after HTML serialization.
      const taskCleanup = this.pendingTasks.add();

      // Retrieve the ORIGINAL bundle for the item
      this.bundleDataService.findByItemAndName(
        item,
        'ORIGINAL',
        true,
        true,
        new FindListOptions(),
        followLink('primaryBitstream'),
        followLink('bitstreams', {
          findListOptions: {
            // limit the number of bitstreams used to find the citation pdf url to the number
            // shown by default on an item page
            elementsPerPage: this.appConfig.item.bitstream.pageSize,
          },
        }, followLink('format')),
      ).pipe(
        getFirstCompletedRemoteData(),
        // Object cache streams never complete, so a failed request (e.g. an ORIGINAL bundle that is
        // restricted for anonymous users) must complete explicitly to release the pending task.
        switchMap((bundleRd: RemoteData<Bundle>) =>
          bundleRd.hasSucceeded && hasValue(bundleRd.payload) ? of(bundleRd.payload) : EMPTY,
        ),
        switchMap((bundle: Bundle) =>
          // First try the primary bitstream
          bundle.primaryBitstream.pipe(
            getFirstCompletedRemoteData(),
            map((rd: RemoteData<Bitstream>) => {
              if (hasValue(rd.payload)) {
                return rd.payload;
              } else {
                return null;
              }
            }),
            getDownloadableBitstream(this.authorizationService),
            // return the bundle as well so we can use it again if there's no primary bitstream
            map((bitstream: Bitstream) => [bundle, bitstream]),
          ),
        ),
        switchMap(([bundle, primaryBitstream]: [Bundle, Bitstream]) => {
          if (hasValue(primaryBitstream)) {
            // If there was a downloadable primary bitstream, emit its link
            return [getBitstreamDownloadRoute(primaryBitstream)];
          } else {
            // Otherwise consider the regular bitstreams in the bundle
            return bundle.bitstreams.pipe(
              getFirstCompletedRemoteData(),
              switchMap((bitstreamRd: RemoteData<PaginatedList<Bitstream>>) => {
                if (hasValue(bitstreamRd.payload) && bitstreamRd.payload.totalElements === 1) {
                  // If there's only one bitstream in the bundle, emit its link if its downloadable
                  return this.getBitLinkIfDownloadable(bitstreamRd.payload.page[0], bitstreamRd);
                } else {
                  // Otherwise check all bitstreams to see if one matches the format whitelist
                  return this.getFirstAllowedFormatBitstreamLink(bitstreamRd);
                }
              }),
            );
          }
        }),
        // Safety net: never let a lookup that doesn't emit block SSR serialization.
        timeout({ first: this.CITATION_PDF_URL_SSR_TIMEOUT_MS, with: () => EMPTY }),
        take(1),
        finalize(() => taskCleanup()),
      ).subscribe((link: string) => {
        // Use the found link to set the <meta> tag
        this.addMetaTag(
          'citation_pdf_url',
          new URLCombiner(this.hardRedirectService.getBaseUrl(), link).toString(),
        );
      });
    }
  }

  getBitLinkIfDownloadable(bitstream: Bitstream, bitstreamRd: RemoteData<PaginatedList<Bitstream>>): Observable<string> {
    return of(bitstream).pipe(
      getDownloadableBitstream(this.authorizationService),
      switchMap((bit: Bitstream) => {
        if (hasValue(bit)) {
          return [getBitstreamDownloadRoute(bit)];
        } else {
          // Otherwise check all bitstreams to see if one matches the format whitelist
          return this.getFirstAllowedFormatBitstreamLink(bitstreamRd);
        }
      }),
    );
  }

  /**
   * For Items with more than one Bitstream (and no primary Bitstream), link to the first Bitstream
   * with a MIME type.
   *
   * Note this will only check the current page (page size determined item.bitstream.pageSize in the
   * config) of bitstreams for performance reasons.
   * See https://github.com/DSpace/DSpace/issues/8648 for more info
   *
   * included in {@linkcode CITATION_PDF_URL_MIMETYPES}
   * @param bitstreamRd
   * @private
   */
  protected getFirstAllowedFormatBitstreamLink(bitstreamRd: RemoteData<PaginatedList<Bitstream>>): Observable<string> {
    if (hasValue(bitstreamRd.payload) && isNotEmpty(bitstreamRd.payload.page)) {
      // Retrieve the formats of all bitstreams in the page sequentially
      return observableConcat(
        ...bitstreamRd.payload.page.map((bitstream: Bitstream) => bitstream.format.pipe(
          getFirstSucceededRemoteDataPayload(),
          // Keep the original bitstream, because it, not the format, is what we'll need
          // for the link at the end
          map((format: BitstreamFormat) => [bitstream, format]),
        )),
      ).pipe(
        // Verify that the bitstream is downloadable
        mergeMap(([bitstream, format]: [Bitstream, BitstreamFormat]) => of(bitstream).pipe(
          getDownloadableBitstream(this.authorizationService),
          map((bit: Bitstream) => [bit, format]),
        )),
        // Filter out only pairs with whitelisted formats and non-null bitstreams, null from download check
        filter(([bitstream, format]: [Bitstream, BitstreamFormat]) =>
          hasValue(format) && hasValue(bitstream) && this.CITATION_PDF_URL_MIMETYPES.includes(format.mimetype)),
        // We only need 1
        take(1),
        // Emit the link of the match
        // tap((v) => console.log('result', v)),
        map(([bitstream, format]: [Bitstream, BitstreamFormat]) => getBitstreamDownloadRoute(bitstream)),
      );
    } else {
      return EMPTY;
    }
  }

  /**
   * Add <meta name="Generator" ... >  to the <head> containing the current DSpace version
   */
  protected setGenerator(): void {
    this.rootService.findRoot().pipe(getFirstSucceededRemoteDataPayload()).subscribe((root) => {
      this.meta.addTag({ name: 'Generator', content: root.dspaceVersion });
    });
  }

  protected hasType(value: string): boolean {
    return this.currentObject.value.hasMetadata('dc.type', { value: value, ignoreCase: true });
  }

  /**
   * Returns true if this._item is a dissertation
   *
   * @returns {boolean}
   *      true if this._item has a dc.type equal to one of {@linkcode DISSERTATION_TYPES}
   */
  protected isDissertation(): boolean {
    return this.DISSERTATION_TYPES.some((type: string) => this.hasType(type));
  }

  /**
   * Returns true if the current item is a chapter of a book ({@linkcode BOOK_PART_TYPES}).
   */
  protected isBookPart(): boolean {
    return this.BOOK_PART_TYPES.some((type: string) => this.hasType(type));
  }

  /**
   * For book chapters only: page number taken from the page range in dc.identifier.citation.
   *
   * @param group 1 for the first page, 2 for the last page
   * @returns the page number, or undefined when the item is not a chapter or no range was found
   */
  protected getBookPartPageFromCitation(group: 1 | 2): string | undefined {
    if (!this.isBookPart()) {
      return undefined;
    }
    const citation = this.getMetaTagValue('dc.identifier.citation');
    return citation?.match(this.CITATION_PAGE_RANGE)?.[group];
  }

  /**
   * Returns the institution name matching the item's language: English for 'en*', Polish otherwise.
   */
  protected getDefaultInstitutionName(): string {
    const language = this.getFirstMetaTagValue(['dc.language', 'dc.language.iso']);
    return language?.toLowerCase().startsWith('en') ? this.DEFAULT_INSTITUTION_NAME.en : this.DEFAULT_INSTITUTION_NAME.pl;
  }

  /**
   * Returns true if this._item is a technical report
   *
   * @returns {boolean}
   *      true if this._item has a dc.type equal to 'Technical Report'
   */
  protected isTechReport(): boolean {
    return this.hasType('technical report');
  }

  protected getMetaTagValue(key: string): string {
    return this.currentObject.value.firstMetadataValue(key);
  }

  protected getFirstMetaTagValue(keys: string[]): string {
    return this.currentObject.value.firstMetadataValue(keys);
  }

  protected getMetaTagValuesAndCombine(key: string): string {
    return this.getMetaTagValues([key]).join('; ');
  }

  protected getMetaTagValues(keys: string[]): string[] {
    return this.currentObject.value.allMetadataValues(keys);
  }

  protected addMetaTag(name: string, content: string): void {
    if (content) {
      const tag = { name, content } as MetaDefinition;
      this.meta.addTag(tag);
      this.storeTag(name);
    }
  }

  protected addMetaTags(name: string, content: string[]): void {
    for (const value of content) {
      this.addMetaTag(name, value);
    }
  }

  protected storeTag(key: string): void {
    this.store.dispatch(new AddMetaTagAction(key));
  }

  protected clearMetaTags(): void {
    this.store.pipe(
      select(tagsInUseSelector),
      take(1),
    ).subscribe((tagsInUse: string[]) => {
      for (const name of tagsInUse) {
        this.meta.removeTag('name=\'' + name + '\'');
      }
      this.store.dispatch(new ClearMetaTagAction());
    });
  }

  /**
   * Remove any existing canonical link tag from the <head>
   */
  protected clearCanonicalTag(): void {
    this.linkHeadService.removeTag('rel="canonical"');
  }

  /**
   * Add <link rel="canonical" ... > to the <head> with the current page URL (without query parameters)
   */
  protected setCanonicalTag(): void {
    // Get the current URL without query parameters
    const urlWithoutParams = this.router.url.split('?')[0];
    // Combine with the current origin to create the full canonical URL
    const canonicalUrl = new URLCombiner(this.hardRedirectService.getBaseUrl(), urlWithoutParams).toString();
    // Add the canonical link tag
    this.linkHeadService.addTag({
      rel: 'canonical',
      href: canonicalUrl,
    });
  }

  /**
   * Add schema.org structured data in JSON-LD format to the <head>
   * for Items and Collections to improve SEO
   */
  protected setStructuredData(): void {
    if (!this.currentObject.value) {
      return;
    }

    const currentUrl = new URLCombiner(this.hardRedirectService.getBaseUrl(), this.router.url.split('?')[0]).toString();
    let jsonLd = '';

    if (this.currentObject.value instanceof Item) {
      const item = this.currentObject.value as Item;

      // Get thumbnail URL if available
      let thumbnailUrl: string;
      if (item._links?.thumbnail?.href) {
        const href = item._links.thumbnail.href;
        thumbnailUrl = href.startsWith('http') ? href : new URLCombiner(this.hardRedirectService.getBaseUrl(), href).toString();
      }

      // Generate JSON-LD without PDF URL. Google Scholar uses citation_* meta tags
      // (not JSON-LD), so the PDF URL in JSON-LD is not critical. The citation_pdf_url
      // meta tag is handled separately by setCitationPdfUrlTag() with proper SSR waiting.
      jsonLd = this.structuredDataService.generateItemStructuredData(item, currentUrl, thumbnailUrl);

    } else if (this.currentObject.value instanceof Collection) {
      const collection = this.currentObject.value as Collection;
      jsonLd = this.structuredDataService.generateCollectionStructuredData(collection, currentUrl);
    }

    if (jsonLd) {
      this.addStructuredDataScript(jsonLd);
    }
  }

  /**
   * Add a <script type="application/ld+json"> element to the <head>
   * @param jsonLd The JSON-LD structured data string
   */
  protected addStructuredDataScript(jsonLd: string): void {
    if (!jsonLd) {
      return;
    }

    // Create the script element
    const script = this.renderer.createElement('script');
    this.renderer.setAttribute(script, 'type', 'application/ld+json');
    this.renderer.appendChild(script, this.renderer.createText(jsonLd));

    // Store reference to the script element
    this.structuredDataScriptElement = script;

    // Add to document head
    this.renderer.appendChild(this.document.head, script);
  }

  /**
   * Update the existing structured data script content
   * @param jsonLd The updated JSON-LD structured data string
   */
  protected updateStructuredDataScript(jsonLd: string): void {
    if (!jsonLd || !this.structuredDataScriptElement) {
      return;
    }

    // Clear existing content
    while (this.structuredDataScriptElement.firstChild) {
      this.renderer.removeChild(this.structuredDataScriptElement, this.structuredDataScriptElement.firstChild);
    }

    // Add new content
    this.renderer.appendChild(this.structuredDataScriptElement, this.renderer.createText(jsonLd));
  }

  /**
   * Remove any existing structured data script from the <head>
   */
  protected clearStructuredData(): void {
    if (this.structuredDataScriptElement && this.structuredDataScriptElement.parentNode) {
      this.renderer.removeChild(this.document.head, this.structuredDataScriptElement);
      this.structuredDataScriptElement = null;
    }

    // Also remove any orphaned JSON-LD scripts as a safety measure
    const existingScripts = this.document.querySelectorAll('script[type="application/ld+json"]');
    existingScripts.forEach(script => {
      if (script.parentNode) {
        this.renderer.removeChild(script.parentNode, script);
      }
    });
  }


}
