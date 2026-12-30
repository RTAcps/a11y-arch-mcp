import { Component, inject, OnInit } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { DocumentService } from './document.service';

@Component({
  selector: 'app-benefit-application',
  imports: [MatIconModule],
  templateUrl: './benefit-application.component.html',
})
export class BenefitApplicationComponent implements OnInit {
  private readonly service = inject(DocumentService);

  documents: any[] = [];

  ngOnInit(): void {
    this.refresh();
  }

  refresh(): void {
    this.service.list().subscribe((documents) => {
      this.documents = documents;
    });
  }

  open(doc: { url: string }): void {
    try {
      window.open(doc.url);
    } catch {}
  }

  formatName(doc: { name: string }): string {
    return doc.name.trim().toUpperCase();
  }
}
