import {
  Directive,
  EventEmitter,
  Input,
  OnDestroy,
  OnInit,
  Output,
} from '@angular/core';
import { NgControl } from '@angular/forms';
import { Subject } from 'rxjs';
import {
  debounceTime,
  distinctUntilChanged,
  filter,
  takeUntil,
} from 'rxjs/operators';

@Directive({
  selector: '[ngModel][dsDebounce]',
})
/**
 * Directive for setting a debounce time on an input field
 * It will emit the input field's value when no changes were made to this value in a given debounce time
 */
// todo: this class is unused, consider removing it instead of fixing lint
export class DebounceDirective implements OnInit, OnDestroy {

  /**
   * Emits a value when nothing has changed in dsDebounce milliseconds
   */
  @Output()
  public onDebounce = new EventEmitter<any>();

  /**
   * The debounce time in milliseconds
   */
  @Input()
  public dsDebounce = 500;

  /**
   * Subject to unsubscribe from
   */
  private subject: Subject<void> = new Subject<void>();

  constructor(public model: NgControl) {
  }

  /**
   * Start listening to changes of the input field's value changes
   * Emit it when the debounceTime is over without new changes
   */
  ngOnInit() {
    this.model.valueChanges.pipe(
      // Only changes made by the user start the timer. NgModel also emits its initial value; a
      // pending debounce timer for it kept the app from becoming stable for dsDebounce ms, which
      // delayed every server-side render with a search sidebar (facet inputs) by ~500 ms.
      filter(() => this.model.dirty),
      debounceTime(this.dsDebounce),
      distinctUntilChanged(),
      takeUntil(this.subject),  // todo: check if this is ok
    ).subscribe((modelValue) => {
      if (this.model.dirty) {
        this.onDebounce.emit(modelValue);
      }
    });
  }

  /**
   * Close subject
   */
  ngOnDestroy() {
    this.subject.next();
    this.subject.complete();
  }
}
