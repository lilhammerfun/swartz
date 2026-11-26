const switcher = document.querySelector(".language-switcher");

if (switcher) {
  document.addEventListener("click", (event) => {
    if (switcher.open && !switcher.contains(event.target)) {
      switcher.open = false;
    }
  });

  switcher.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && switcher.open) {
      event.preventDefault();
      switcher.open = false;
      switcher.querySelector("summary").focus();
    }
  });
}
