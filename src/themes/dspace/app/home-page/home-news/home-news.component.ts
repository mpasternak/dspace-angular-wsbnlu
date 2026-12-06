import { AsyncPipe } from '@angular/common';
import {
  Component,
  inject,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { MarkdownViewerComponent } from 'src/app/shared/markdown-viewer/markdown-viewer.component';

import { HomeNewsComponent as BaseComponent } from '../../../../../app/home-page/home-news/home-news.component';

/**
 * Baner strony głównej Akademii WSB-NLU: jasna karta z tytułem i wyszukiwarką
 * obok zdjęcia (układ jak na stronie głównej uczelni).
 */
@Component({
  selector: 'ds-themed-home-news',
  styleUrls: ['./home-news.component.scss'],
  templateUrl: './home-news.component.html',
  imports: [
    AsyncPipe,
    FormsModule,
    MarkdownViewerComponent,
    TranslateModule,
  ],
})
export class HomeNewsComponent extends BaseComponent {
  query = '';

  private router = inject(Router);

  search(): void {
    const query = this.query.trim();
    void this.router.navigate(['/search'], { queryParams: query ? { query } : {} });
  }
}
