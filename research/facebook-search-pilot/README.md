# Pilot wyszukiwania Facebooka

Nie wdrażać ani nie scalać z main. Brak zmian aplikacji, bazy i workflow. Node 24.

`node research/facebook-search-pilot/probe.mjs --self-test`

Po potwierdzeniu warunków licencji dostawców i komercyjnego wykorzystania danych ustaw lokalnie BRAVE_SEARCH_API_KEY i/lub EXA_API_KEY oraz PILOT_AUTHORIZED=yes. Uruchom `node research/facebook-search-pilot/probe.mjs`. Maksymalnie 6 zapytań na dostawcę na uruchomienie. Nie zapisuj kluczy w repozytorium. Nie używa sesji Facebooka ani nie pobiera stron Facebooka.

Wyniki są wyłącznie kandydatami z indeksu, nie leadami. Ręcznie sprawdź publiczny dostęp, datę do 30 dni, intencję zakupu nowego auta w Polsce oraz zgodność marki. Nie zapisuj danych kontaktowych ani tożsamości. Porównaj z 30 ręcznie zebranymi publicznymi postami; raportuj recall, precision, koszt na zweryfikowany lead i błędy API. Brak klucza lub błąd nie oznacza braku leadów. Filtry dat dostawców nie dowodzą daty publikacji. Nie uruchamiaj automatycznego harmonogramu przed oceną wyników i zgodą właściciela.
