-- Office reference data for the one division the scenarios use: Manhattan (region 02, group NY,
-- court 0208, division 081; real codes). getCaseSummary joins AO_CS to every table below.

DELETE FROM dbo.AO_CS_DIV;
DELETE FROM dbo.AO_OFFICE;
DELETE FROM dbo.AO_COURT;
DELETE FROM dbo.AO_GRP_DES;
DELETE FROM dbo.AO_REGION;
GO

INSERT INTO dbo.AO_REGION (REGION_ID, REGION_NAME) VALUES ('02', 'NEW YORK');
INSERT INTO dbo.AO_GRP_DES (GRP_DES, REGION_ID) VALUES ('NY', '02');
INSERT INTO dbo.AO_COURT (COURT_ID, COURT_TITLE, COURT_NAME, DISTRICT_ALPHA)
  VALUES ('0208', 'United States Bankruptcy Court', 'Southern District of New York', 'NYS');
INSERT INTO dbo.AO_OFFICE (COURT_ID, OFFICE_CODE, OFFICE_NAME, OFFICE_NAME_DISPLAY, CAMS)
  VALUES ('0208', '1', 'Manhattan', 'Manhattan', 'Y');
INSERT INTO dbo.AO_CS_DIV (CS_DIV, GRP_DES, COURT_ID, OFFICE_CODE, STATE, CS_DIV_ACMS)
  VALUES ('081', 'NY', '0208', '1', 'NY', '081');
GO
