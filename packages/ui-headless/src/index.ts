export * from './KeyboardShortcuts';

export class A11yHooks {
  static makeClickable(element: HTMLElement, onClick: () => void) {
    element.setAttribute('role', 'button');
    element.tabIndex = 0;
    
    element.addEventListener('click', onClick);
    element.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onClick();
      }
    });
  }
}
