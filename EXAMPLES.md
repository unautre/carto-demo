# ANFR french radio antennas

To visualize all radio antennas (>5W) in France, go there:

https://www.data.gouv.fr/datasets/donnees-sur-les-installations-radioelectriques-de-plus-de-5-watts-1

And download the file named "Tables supports antennes émetteurs bandes octobre 2026". Unzip it in the files/ directory

In the app, click the "Add layer" button, select "DuckDB", render as "Scatterplot", and in the SQL query, write:

```sql
SELECT
  (COR_NB_DG_LAT + (COR_NB_MN_LAT / 60.0) + (COR_NB_SC_LAT / 3600.0))
    * if(COR_CD_NS_LAT = 'N', 1, -1) as lat,
  (COR_NB_DG_LON + (COR_NB_MN_LON / 60.0) + (COR_NB_SC_LON / 3600.0))
    * if(COR_CD_EW_LON = 'E', 1, -1) as lon,
  SUP_ID, STA_NM_ANFR, NAT_ID,
  ADR_LB_LIEU, ADR_NM_CP
FROM read_csv("http://localhost/files/SUP_SUPPORT.txt");
```

This uses DuckDB to load the csv file, decode the degrees / minutes / seconds into a latitude and longitude, and then plot it.

# French speed cameras

Go to the dataset: https://www.data.gouv.fr/datasets/liste-des-radars-fixes-en-france

And download the "jeu-de-donnees-liste-des-radars-fixes-en-france-12-2025.csv" file. Unzip it in the files/ directory

In the app, click the "Add layer" button, select "DuckDB", render as "Scatterplot", and in the SQL query, write:
```sql
SELECT
  Latitude as lat,
  Longitude as lon,
  *
FROM read_csv("http://localhost/files/jeu-de-donnees-liste-des-radars-fixes-en-france-12-2025.csv",
	encoding='latin-1', types = {'Latitude': 'DOUBLE', 'Longitude': 'DOUBLE'})
```
