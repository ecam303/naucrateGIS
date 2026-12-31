# References

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md)

Every method the guide names, with the publication or standard it comes from. The pages of the guide point here, for
example "(Horn 1981)".

- **Where the list comes from.** It follows the program's own register, [docs/SOURCES.md](../SOURCES.md), which says
  for every file of the code what it does and where the method is from. That register is the one to trust when the two
  differ.
- **⚠ means not yet compared with the original.** The reference is the one the method is normally credited to, but
  nobody has yet put the code beside the publication. A result that matters should be checked against the source.
- **How the code was written.** The program is written by Rosie Campbell with the assistance of Claude (Anthropic), an
  AI model. Nothing is copied from another program; the methods are written from their published descriptions.
- **Citing the program itself.** Use `CITATION.cff` in the repository, and cite the method's own paper beside it.

## Coordinates and placing things

- <a id="karney-2011"></a>**Karney 2011.** Karney, C.F.F. (2011) Transverse Mercator with an accuracy of a few nanometers. *Journal of Geodesy* 85(8): 475–485. Used for UTM, local site grids and the Greek Grid (reprojection of layers and models).
- <a id="mdb-reader"></a>**mdb-reader.** Pätzold, A. and contributors, *mdb-reader* 4.0.0 (MIT): a JavaScript reader of Microsoft Access files (Jet 3 to ACE 16; `.mdb` and `.accdb`), after the Java library Jackcess and the notes of the mdbtools project on the file format. Used to read Access databases in the browser, read-only.
- <a id="epsg"></a>**EPSG.** IOGP Geomatics Committee, *EPSG Geodetic Parameter Dataset* (epsg.org), v12.029 as carried by PROJ 9.8.1: the parameters of every projected grid the program offers, and for each the shift of its datum to WGS 84 (PROJ's best transformation for the grid's area that needs no grid file). The three-parameter shift from GGRS87 to WGS 84 is the one EPSG lists for the Greek Grid. ⚠ the program carries a reduced form of the dataset; the register itself is the authority.
- <a id="proj4js"></a>**proj4js.** Adair, M., Greenwood, R., Richard, D., Irons, S., Terral, O. and contributors, *Proj4js* 2.23.1 (MIT), the JavaScript port of PROJ (PROJ contributors (2025) *PROJ coordinate transformation software library*, Open Source Geospatial Foundation, proj.org). Used for every grid that is not Transverse Mercator on a built-in datum. It is given no grid-shift files, so datum shifts are Helmert transformations.
- <a id="dma-1989"></a>**DMA 1989.** Defense Mapping Agency (1989) *The Universal Grids: Universal Transverse Mercator (UTM) and Universal Polar Stereographic (UPS)*. DMA Technical Manual 8358.2. The numbering of UTM zones, with the exceptions for south-west Norway and Svalbard, used to choose a zone from a latitude and longitude. ⚠ not checked against the original.
- <a id="horn-1987"></a>**Horn 1987.** Horn, B.K.P. (1987) Closed-form solution of absolute orientation using unit quaternions. *Journal of the Optical Society of America A* 4(4): 629–642. Used by *Align (point pairs)*.
- <a id="bookstein-1989"></a>**Bookstein 1989.** Bookstein, F.L. (1989) Principal warps: thin-plate splines and the decomposition of deformations. *IEEE Transactions on Pattern Analysis and Machine Intelligence* 11(6): 567–585. The thin plate spline of *Georeference*: kernel U(r) = r² ln r², no smoothing. ⚠ not checked against the original.
- <a id="hartley-1997"></a>**Hartley 1997.** Hartley, R.I. (1997) In defense of the eight-point algorithm. *IEEE Transactions on Pattern Analysis and Machine Intelligence* 19(6): 580–593. Bringing coordinates to zero mean and unit size before a least-squares fit (polynomial, projective and spline fits of *Georeference*). ⚠ not checked against the original.
- <a id="hartley-zisserman-2003"></a>**Hartley and Zisserman 2003.** Hartley, R. and Zisserman, A. (2003) *Multiple View Geometry in Computer Vision*, 2nd edn. Cambridge University Press. The projective (homography) fit from four or more points by the direct linear transformation. ⚠ not checked against the original.
- <a id="umeyama-1991"></a>**Umeyama 1991.** Umeyama, S. (1991) Least-squares estimation of transformation parameters between two point patterns. *IEEE Transactions on Pattern Analysis and Machine Intelligence* 13(4): 376–380. The similarity fit (shift, turn, one scale) of *Warp*, Plan Studio's control points and local grids. ⚠ the 2D case was written here and not compared.
- <a id="kasa-1976"></a>**Kåsa 1976.** Kåsa, I. (1976) A circle fitting procedure and its error analysis. *IEEE Transactions on Instrumentation and Measurement* 25: 8–14. Curved walls in reconstructions.
- <a id="douglas-peucker-1973"></a>**Douglas & Peucker 1973.** Douglas, D.H. & Peucker, T.K. (1973) Algorithms for the reduction of the number of points required to represent a digitized line or its caricature. *The Canadian Cartographer* 10(2): 112–122. The idea behind splitting a wall line into straight and curved pieces (details checked against library records, 21 Dec 2026).

## Surfaces, terrain and relief

- <a id="horn-1981"></a>**Horn 1981.** Horn, B.K.P. (1981) Hill shading and the reflectance map. *Proceedings of the IEEE* 69(1): 14–47. Slope, aspect and hillshade.
- <a id="zaksek-2011"></a>**Zakšek et al. 2011.** Zakšek, K., Oštir, K. & Kokalj, Ž. (2011) Sky-View Factor as a Relief Visualization Technique. *Remote Sensing* 3(2): 398–415.
- <a id="kokalj-2011"></a>**Kokalj et al. 2011.** Kokalj, Ž., Zakšek, K. & Oštir, K. (2011) Application of Sky-View Factor for the Visualization of Historic Landscape Features in Lidar-Derived Relief Models. *Antiquity* 85(327): 263–273.
- <a id="kokalj-somrak-2019"></a>**Kokalj & Somrak 2019.** Kokalj, Ž. & Somrak, M. (2019) Why Not a Single Image? Combining Visualizations to Facilitate Fieldwork and On-Screen Mapping. *Remote Sensing* 11(7): 747. The VAT pictures. The relief pictures are the ones made popular by the Relief Visualization Toolbox (ZRC SAZU), which asks its users to cite this paper; no code of the toolbox is used.
- <a id="yokoyama-2002"></a>**Yokoyama et al. 2002.** Yokoyama, R., Shirasawa, M. & Pike, R.J. (2002) Visualizing Topography by Openness: A New Application of Image Processing to Digital Elevation Models. *Photogrammetric Engineering & Remote Sensing* 68(3): 257–265.
- <a id="hesse-2010"></a>**Hesse 2010.** Hesse, R. (2010) LiDAR-derived Local Relief Models: a new tool for archaeological prospection. *Archaeological Prospection* 17(2): 67–72.
- <a id="devereux-2008"></a>**Devereux et al. 2008.** Devereux, B.J., Amable, G.S. & Crow, P. (2008) Visualisation of LiDAR terrain models for archaeological feature detection. *Antiquity* 82(317): 470–479. Multi-direction hillshade.
- <a id="franklin-ray-1994"></a>**Franklin & Ray 1994.** Franklin, W.R. & Ray, C.K. (1994) Higher isn't necessarily better: visibility algorithms and experiments. *Advances in GIS Research: 6th International Symposium on Spatial Data Handling*, 751–770. The viewshed's method ("R3": one exact sight line to every cell). ⚠ cited from memory of its content.
- <a id="fisher-1993"></a>**Fisher 1993.** Fisher, P.F. (1993) Algorithm and implementation uncertainty in viewshed analysis. *International Journal of Geographical Information Systems* 7(4): 331–347. Why the edge of a viewshed is approximate. ⚠ cited from memory of its content.
- <a id="copernicus"></a>**Copernicus DEM.** Copernicus DEM GLO-30 (ESA / European Union), a 30 m model of the earth's surface, served as map tiles by Mapterhorn (https://mapterhorn.com). The data behind *Regional terrain*. ⚠ the exact attribution wording the licence asks for is still to be checked against the licence text.
- **Volume.** The volume between two surfaces is the height-field ("cut and fill") sum on a regular grid, the standard method of GIS programs; it has no single publication.
- **Contours.** Marching squares, the standard way to draw lines of equal height on a grid; it has no single publication here. ⚠

## Finds in space

- <a id="silverman-1986"></a>**Silverman 1986.** Silverman, B.W. (1986) *Density Estimation for Statistics and Data Analysis*. Chapman & Hall. Kernel density (*Find density*).
- <a id="clark-evans-1954"></a>**Clark & Evans 1954.** Clark, P.J. & Evans, F.C. (1954) Distance to nearest neighbor as a measure of spatial relationships in populations. *Ecology* 35(4): 445–453. The nearest-neighbour index R.
- <a id="donnelly-1978"></a>**Donnelly 1978.** Donnelly, K. (1978) Simulations to determine the variance and edge effect of total nearest neighbour distance. In Hodder, I. (ed.) *Simulation Studies in Archaeology*. Cambridge University Press, 91–95. The edge correction of R. ⚠ constants not yet compared.
- <a id="ripley-1977"></a>**Ripley 1977.** Ripley, B.D. (1977) Modelling spatial patterns. *Journal of the Royal Statistical Society B* 39(2): 172–212. Ripley's K.
- <a id="besag-1977"></a>**Besag 1977.** Besag, J. (1977) Comment on Ripley. *Journal of the Royal Statistical Society B* 39(2): 193–195. The L function, in which K is drawn.
- <a id="diggle-1983"></a>**Diggle 1983.** Diggle, P.J. (1983) *Statistical Analysis of Spatial Point Patterns*. Academic Press. The Monte Carlo test of the whole curve.
- <a id="getis-ord-1992"></a>**Getis & Ord 1992.** Getis, A. & Ord, J.K. (1992) The analysis of spatial association by use of distance statistics. *Geographical Analysis* 24(3): 189–206.
- <a id="ord-getis-1995"></a>**Ord & Getis 1995.** Ord, J.K. & Getis, A. (1995) Local spatial autocorrelation statistics: distributional issues and an application. *Geographical Analysis* 27(4): 286–306. Hot spots (Gi*).
- <a id="andrew-1979"></a>**Andrew 1979.** Andrew, A.M. (1979) Another efficient algorithm for convex hulls in two dimensions. *Information Processing Letters* 9(5): 216–219. The outline round a group of finds when a context has no polygon.
- <a id="franklin-pnpoly"></a>**Franklin, PNPOLY.** Franklin, W.R. (1970–2003) *PNPOLY: Point Inclusion in Polygon Test*, https://wrfranklin.org/Research/Short_Notes/pnpoly.html. Whether a point is inside an outline (lasso, crop, clip, count, spatial join).
- <a id="jaccard-1912"></a>**Jaccard 1912.** Jaccard, P. (1912) The distribution of the flora in the alpine zone. *New Phytologist* 11: 37–50. How alike two places are: the kinds they share over all the kinds either has.

## Statistics

- <a id="spearman-1904"></a>**Spearman 1904.** Spearman, C. (1904) The proof and measurement of association between two things. *American Journal of Psychology* 15: 72–101. Rank correlation.
- <a id="mann-whitney-1947"></a>**Mann & Whitney 1947.** Mann, H.B. & Whitney, D.R. (1947) On a test of whether one of two random variables is stochastically larger than the other. *Annals of Mathematical Statistics* 18(1): 50–60.
- <a id="fisher-1922"></a>**Fisher 1922.** Fisher, R.A. (1922) On the interpretation of χ² from contingency tables, and the calculation of P. *Journal of the Royal Statistical Society* 85(1): 87–94. Fisher's exact test. ⚠ the two-sided rule follows common practice and is not yet compared.
- <a id="haldane-1955"></a>**Haldane 1955.** Haldane, J.B.S. (1955) The estimation and significance of the logarithm of a ratio of frequencies. *Annals of Human Genetics* 20: 309–311. Adding 0.5 to every cell when a cell is empty. ⚠
- <a id="phipson-smyth-2010"></a>**Phipson & Smyth 2010.** Phipson, B. & Smyth, G.K. (2010) Permutation P-values should never be zero. *Statistical Applications in Genetics and Molecular Biology* 9(1): Article 39. ⚠
- <a id="benjamini-hochberg-1995"></a>**Benjamini & Hochberg 1995.** Benjamini, Y. & Hochberg, Y. (1995) Controlling the false discovery rate: a practical and powerful approach to multiple testing. *Journal of the Royal Statistical Society B* 57(1): 289–300. The adjusted p-value ("q") wherever many things are tested at once.
- <a id="hurlbert-1984"></a>**Hurlbert 1984.** Hurlbert, S.H. (1984) Pseudoreplication and the design of ecological field experiments. *Ecological Monographs* 54(2): 187–211. Why the Lasso shuffles whole sub-units and not single finds.
- <a id="abramowitz-stegun-1964"></a>**Abramowitz & Stegun 1964.** Abramowitz, M. & Stegun, I.A. (1964) *Handbook of Mathematical Functions*. National Bureau of Standards, formula 26.2.17. The normal curve used for large groups.
- <a id="jenks-1967"></a>**Jenks 1967.** Jenks, G.F. (1967) The data model concept in statistical mapping. *International Yearbook of Cartography* 7: 186–190. Natural breaks.
- <a id="shepard-1968"></a>**Shepard 1968.** Shepard, D. (1968) A two-dimensional interpolation function for irregularly-spaced data. *Proceedings of the 23rd ACM National Conference*, 517–524. Inverse-distance weighting, the fallback of *Heights by context*. ⚠

### Charts and diversity

These seven are the references the measures are normally credited to. The details of Pielou 1966, Hurlbert 1971 and
Pearson 1900 were checked against library records on 21 Dec 2026; the others are from general knowledge. ⚠ None of
the seven has yet been compared with the code.

- <a id="shannon-1948"></a>**Shannon 1948.** Shannon, C.E. (1948) A mathematical theory of communication. *Bell System Technical Journal* 27: 379–423, 623–656. Shannon diversity H′.
- <a id="simpson-1949"></a>**Simpson 1949.** Simpson, E.H. (1949) Measurement of diversity. *Nature* 163: 688. Simpson diversity 1 − D.
- <a id="pielou-1966"></a>**Pielou 1966.** Pielou, E.C. (1966) The measurement of diversity in different types of biological collections. *Journal of Theoretical Biology* 13: 131–144. Evenness J.
- <a id="hurlbert-1971"></a>**Hurlbert 1971.** Hurlbert, S.H. (1971) The nonconcept of species diversity: a critique and alternative parameters. *Ecology* 52(4): 577–586. Rarefaction: the number of kinds expected in a sample of a given size.
- <a id="pearson-1900"></a>**Pearson 1900.** Pearson, K. (1900) On the criterion that a given system of deviations from the probable in the case of a correlated system of variables is such that it can be reasonably supposed to have arisen from random sampling. *Philosophical Magazine* Series 5, 50(302): 157–175. The chi-square test.
- <a id="cramer-1946"></a>**Cramér 1946.** Cramér, H. (1946) *Mathematical Methods of Statistics*. Princeton University Press. Cramér's V, the strength of the link in a cross-table.
- <a id="tukey-1977"></a>**Tukey 1977.** Tukey, J.W. (1977) *Exploratory Data Analysis*. Addison-Wesley. The box plot, with whiskers at 1.5 times the height of the box.

## Stratigraphy and recording

- <a id="harris-1979"></a>**Harris 1979.** Harris, E.C. (1979) *Principles of Archaeological Stratigraphy*. Academic Press (2nd ed. 1989). The Harris matrix, and single-context recording behind the starter tables.

## Colours

- <a id="harrower-brewer-2003"></a>**Harrower & Brewer 2003.** Harrower, M. & Brewer, C.A. (2003) ColorBrewer.org: an online tool for selecting colour schemes for maps. *The Cartographic Journal* 40(1): 27–37. The graduated ramps and the Spectral palette.
- <a id="matplotlib-maps"></a>**Viridis, Magma, Inferno, Plasma.** The matplotlib colour maps by Nathaniel Smith and Stéfan van der Walt (public domain). ⚠ the colours were entered by hand and not yet compared with the original tables.
- <a id="nunez-2018"></a>**Nuñez et al. 2018.** Nuñez, J.R., Anderton, C.R. & Renslow, R.S. (2018) Optimizing colormaps with consideration for color vision deficiency to enable accurate interpretation of scientific data. *PLoS ONE* 13(7): e0199239. Cividis. ⚠
- <a id="mikhailov-2019"></a>**Mikhailov 2019.** Mikhailov, A. (2019) Turbo, an improved rainbow colormap for visualization. Google AI blog. ⚠
- <a id="moreland-2009"></a>**Moreland 2009.** Moreland, K. (2009) Diverging color maps for scientific visualization. *Advances in Visual Computing (ISVC 2009)*. Cool-warm. ⚠

## File formats and standards

- <a id="esri-1998"></a>**ESRI 1998.** ESRI (1998) *ESRI Shapefile Technical Description*. Shapefiles and DBF tables.
- <a id="ogc-geopackage"></a>**OGC GeoPackage.** Open Geospatial Consortium, *GeoPackage Encoding Standard*, OGC 12-128r18.
- <a id="ogc-geotiff"></a>**OGC GeoTIFF.** Adobe (1992) *TIFF Revision 6.0*; Open Geospatial Consortium (2019) *OGC GeoTIFF Standard*, 19-008r4.
- <a id="rfc-7946"></a>**RFC 7946.** IETF (2016) *The GeoJSON Format*.
- <a id="rfc-4180"></a>**RFC 4180.** Shafranovich, Y. (2005) *Common Format and MIME Type for Comma-Separated Values (CSV) Files*. IETF.
- <a id="ogc-wkt"></a>**OGC Simple Features.** Open Geospatial Consortium, *Simple Feature Access* (ISO 19125-1; the Z form of OGC 06-103r4). Shapes written as text (WKT).
- <a id="fips-180-4"></a>**FIPS 180-4.** NIST, *Secure Hash Standard*. The SHA-256 checksums of an archive package.
- <a id="dxf"></a>**DXF Reference.** Autodesk, *DXF Reference*. DXF drawings; DWG drawings are read by GNU LibreDWG and PDF pages by pdf.js, both bundled. ⚠
- <a id="ads-g2gp"></a>**ADS / Digital Antiquity.** Archaeology Data Service / Digital Antiquity, *Guides to Good Practice: 3D Models*, section "Archiving 3D data", https://guides.archaeologydataservice.ac.uk/g2gp/3d_3-2 (read 27 Nov 2026).
- <a id="dans-3d"></a>**DANS.** DANS, *File formats: 3D data*, https://dans.knaw.nl/en/?p=13094 (read 27 Nov 2026).

## Programs that guided the design

No code of these programs is used; their way of working guided some screens.

- **QGIS**: the digitizing tools of *Draw new shapes*, the layout editor, the scale bar, the names of the class methods.
- **ArcGIS Pro**: the definition query, the orientation navigator, Hot Spot Analysis.
- **CloudCompare**: aligning by point pairs and cutting with a lasso.

## Bundled libraries

three.js (3D drawing and the readers of DAE, FBX, glTF, PLY, STL), geotiff.js (GeoTIFF), sql.js (GeoPackage), Turf.js
(buffer, clip, dissolve), pdf.js (PDF pages), LibreDWG (DWG drawings), proj4js (map projections) and mdb-reader (Microsoft Access files). Their licences are in
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
