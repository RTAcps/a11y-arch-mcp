import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { type ApplicantDocument, DocumentService } from './document.service';

@Component({
  selector: 'app-benefit-application',
  imports: [MatIconModule],
  templateUrl: './benefit-application.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BenefitApplicationComponent implements OnInit {
  private readonly service = inject(DocumentService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly rawDocuments = signal<ApplicantDocument[]>([]);

  readonly errorMessage = signal('');
  readonly documents = computed(() =>
    this.rawDocuments().map((doc) => ({ ...doc, displayName: doc.name.trim().toUpperCase() })),
  );

  ngOnInit(): void {
    this.refresh();
  }

  refresh(): void {
    this.service
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (documents) => this.rawDocuments.set(documents),
        error: () => this.errorMessage.set('Your documents could not be loaded.'),
      });
  }

  open(doc: { url: string }): void {
    try {
      window.open(doc.url);
    } catch {
      this.errorMessage.set('The document could not be opened.');
    }
  }
}
