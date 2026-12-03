(() => {
  const selector='button, input[type="button"], input[type="submit"], a[href], summary, [role="button"], [role="tab"]';
  const resetTimers=new WeakMap();

  document.addEventListener('click', event=>{
    const control=event.target instanceof Element?event.target.closest(selector):null;
    if (!control||control.matches(':disabled, [aria-disabled="true"]')) return;
    if (control.matches('summary')&&event.target.closest('input, select, textarea, label')) return;
    clearTimeout(resetTimers.get(control));
    control.setAttribute('data-control-pressed','');
    resetTimers.set(control,setTimeout(()=>{
      control.removeAttribute('data-control-pressed');
      resetTimers.delete(control);
    },220));
  },true);
})();
