import { AsyncPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnInit,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { DSONameService } from '@dspace/core/breadcrumbs/dso-name.service';
import { Community } from '@dspace/core/shared/community.model';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';

import { TopLevelCommunityListComponent as BaseComponent } from '../../../../../app/home-page/top-level-community-list/top-level-community-list.component';
import { ErrorComponent } from '../../../../../app/shared/error/error.component';
import { ThemedLoadingComponent } from '../../../../../app/shared/loading/themed-loading.component';
import { VarDirective } from '../../../../../app/shared/utils/var.directive';

/** Wygląd kafla zbioru: ikona Font Awesome i kolor tła. */
export interface CommunityTileStyle {
  icon: string;
  color: TileColor;
}

export type TileColor = 'navy' | 'gold' | 'blue' | 'deep';

/**
 * Ikony i kolory kafli zbiorów najwyższego poziomu, po handle.
 * Zbiór spoza listy dostaje ikonę domyślną i kolor z palety po kolei.
 */
export const COMMUNITY_TILE_STYLES: Record<string, CommunityTileStyle> = {
  '11199/12': { icon: 'fa-book-open', color: 'navy' },              // Biblioteka WSB-NLU
  '11199/23': { icon: 'fa-lightbulb', color: 'gold' },              // Centrum Innowatyki
  '11199/14': { icon: 'fa-newspaper', color: 'blue' },              // Czasopisma naukowe
  '11199/39': { icon: 'fa-graduation-cap', color: 'deep' },         // Prace dyplomowe
  '11199/533': { icon: 'fa-flask', color: 'navy' },                 // Projekty badawcze
  '11199/301': { icon: 'fa-layer-group', color: 'gold' },           // Serie wydawnicze
  '11199/15': { icon: 'fa-building-columns', color: 'blue' },       // Wydział Nauk Społecznych i Informatyki
  '11199/288': { icon: 'fa-location-dot', color: 'deep' },          // Wydział Zamiejscowy w Tarnowie
  '11199/7392': { icon: 'fa-camera', color: 'navy' },               // Z życia uczelni
};

const DEFAULT_ICON = 'fa-folder-open';
const PALETTE: TileColor[] = ['navy', 'gold', 'blue', 'deep'];

/**
 * Zbiory najwyższego poziomu jako kolorowe kafle z liczbą pozycji
 * (propozycja 4 z 05.12.2026). Liczba pozycji to archivedItemsCount z REST API.
 */
@Component({
  selector: 'ds-themed-top-level-community-list',
  styleUrls: ['./top-level-community-list.component.scss'],
  templateUrl: './top-level-community-list.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncPipe,
    ErrorComponent,
    RouterLink,
    ThemedLoadingComponent,
    TranslateModule,
    VarDirective,
  ],
})
export class TopLevelCommunityListComponent extends BaseComponent implements OnInit {

  protected translate = inject(TranslateService);
  protected dsoNameService = inject(DSONameService);

  /** Kafle nie mają stronicowania: wszystkie zbiory najwyższego poziomu na jednej stronie. */
  ngOnInit(): void {
    this.config.pageSize = Math.max(this.config.pageSize, 50);
    super.ngOnInit();
  }

  /** 9898 → „9 898” (spacja nierozdzielająca, jak w polskiej typografii). */
  formatCount(count: number): string {
    return String(count).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  }

  tileStyle(community: Community, index: number): CommunityTileStyle {
    // handle to dc.identifier.uri, np. http://hdl.handle.net/11199/12 — klucz mapy to końcówka
    const handle = community.handle?.match(/(\d+\/\d+)\/?$/)?.[1];
    return COMMUNITY_TILE_STYLES[handle] ?? {
      icon: DEFAULT_ICON,
      color: PALETTE[index % PALETTE.length],
    };
  }

  /**
   * Nazwy zbiorów są dwujęzyczne („Prace dyplomowe / Diploma Theses”);
   * na kaflu pokazujemy część w języku interfejsu.
   */
  tileName(community: Community, lang: string): string {
    const parts = this.dsoNameService.getName(community).split(' / ');
    if (lang === 'en' && parts.length > 1) {
      return parts[1].trim();
    }
    return parts[0].trim();
  }
}
