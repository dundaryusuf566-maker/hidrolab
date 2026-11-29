# HidroLab — Endüstriyel Atık Su Membran Tasarım, CFD ve Canlı Makine Simülasyonu Laboratuvarı

**HidroLab**, endüstriyel atık su arıtımı için gözenekli membran mimarilerini yapay zekâ destekli çok amaçlı evrimsel optimizasyonla tasarlayan, yüksek sadakatli **D2Q9-TRT AMR CFD** ile doğrulayan, **parametrik 3D CAD** ve **1:1 üretime hazır çalışabilir filtrasyon makinesi simülasyonu** üzerinde canlı test eden ve **Tesis Dijital İkizi** ile CapEx/OpEx ekonomisi ile gözenek ömrünü hesaplayan entegre bir mühendislik laboratuvarıdır.


> **Live demo:** _(GitHub Pages linki push sonrası eklenecek / will be added after first deploy)_ · **Devpost:** Creators AI Winter Challenge 2026

## English Summary

**HidroLab** is a browser-based engineering lab for designing porous filtration membranes for **industrial wastewater treatment**. Instead of trial-and-error lab casting, it lets an engineer explore thousands of membrane designs in minutes and see how a chosen design behaves from the pore scale up to a full treatment plant.

**Problem.** Industrial effluents (textile dye-houses, oily petrochemical streams, electroplating/heavy-metal, municipal MBR, pharma) foul membranes quickly. Choosing material, pore size, porosity and surface chemistry is a multi-objective trade-off between flux, rejection, fouling resistance, energy and lifecycle cost — normally explored with slow and expensive experiments.

**How it works.**
1. **Evolution engine** — a memetic NSGA-II (μ+λ survival, Deb constraint-domination, Latin-hypercube start) evolves a 9-gene membrane genome across an **11-material catalogue** (7 polymers, 4 ceramics) with **user-editable material costs**, scored on flux, rejection (log-passage), fouling, specific energy and lifecycle membrane cost per m³.
2. **2D pore-scale CFD** — a D2Q9 two-relaxation-time Lattice-Boltzmann solver with 2× adaptive mesh refinement and particle tracking checks the analytical model and feeds fouling signals back into the search.
3. **Parametric 3D CAD** — membrane patch, single pore, print-ready 47 mm / 2510 cartridges (binary STL) and a filtration skid with BOM export.
4. **Live machine simulation** — PLC/HMI logic, Hermia fouling, automatic backwash/CIP cycles and fault injection.
5. **Plant digital twin** — coagulation + UF + NF/RO train, pore-fatigue lifetime, CapEx/OpEx, NPV and 1-year ROI, all driven by one consistent membrane lifetime.

**Tech.** React 19 + TypeScript, Vite, Tailwind CSS v4, Three.js. Runs fully client-side (no backend, no API keys). 32 automated tests (`npm test`) cover the physics, optimizer, economics and session I/O.

**Scope & limitations.** HidroLab is a **screening / decision-support tool**. Its analytical models are calibrated engineering correlations, material properties and default prices are indicative (editable), and the "ISO/ASTM" panels are model-based proxy checks — **not certification**. Designs should be validated experimentally before manufacture.

### Development history & AI assistance (originality disclosure)

- HidroLab is a **recent project** by the author, started shortly before this submission.
- Concept, domain scope, requirements and testing direction: **project author**.
- The application code was generated iteratively with help from **Google AI Studio's coding agent**, under the author's direction.
- Review and extension with **Claude (Anthropic)** during the challenge: bug fixes (constraint handling in the optimizer, one consistent membrane lifetime across the economics panels, React state-update side effects), μ+λ NSGA-II survival, calibrated soft-saturating scoring, the 11-material catalogue with user-editable costs, additional tests and the CI / GitHub Pages deployment.

### Quick start

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # physics, optimizer, economics & session tests
npm run build      # production build
```

---

## Temel Modüller ve Geliştirmeler

### 1. Evrim Motoru — Memetik NSGA-II + LHS + Kapalı Döngü CFD-Güdümlü Ajan
- **9 Boyutlu Membran Genomu**: Malzeme (11 malzemelik katalog — polimer: `PVDF`, `PES`, `PSf`, `PAN`, `CA`, `PP`, `PTFE`; seramik: `α-Al₂O₃`, `TiO₂`, `ZrO₂`, `SiC`), gözenek çapı (`d_p`), gözeneklilik (`ε`), aktif kalınlık (`δ`), kıvrımlılık/tortuozite (`τ`), konik asimetri oranı, aktif deri kalınlığı (`δ_deri`), ASTM gözenek dağılımı (`σ_p`), su temas açısı (`θ`) ve yüzey zeta potansiyeli (`ζ`).
- **Katmanlı Latin Hiperküp (LHS)** başlangıç örneklemesi ile 4 membran matris malzemesi ve tüm fiziksel tasarım uzayı dengeli taranır.
- **Memetik NSGA-II (μ+λ) + Yerel Koordinat İyileştirme (Local Coordinate Polishing)**: Ebeveyn ve çocuklar tek havuzda yarışır; hayatta kalanlar Deb kısıt-baskınlığı (uygun tasarım her zaman uygunsuz tasarımı baskılar) ile 5 amaçlı (akı, giderim, tıkanma direnci, SEC, CAPEX yoğunluğu $/m²·LMH) Pareto cephelerinden ve kalabalık mesafesiyle seçilir; kullanıcı ağırlıklı şampiyon her zaman korunur. Pareto sıralaması, kalabalık mesafesi (*crowding distance*), hiperhacim (*hypervolume*), popülasyon çeşitliliği ve stagnasyon algılayıcı adaptif mutasyon (`σ`) ile yakınsama hızlandırılır.
- **Malzeme Kataloğu & Kullanıcı Tanımlı Maliyet**: Her malzeme için mekanik (E, çekme/eğilme dayanımı, K_IC), kimyasal (CIP/klor bütçesi), maks. TMP ve maks. işletme sıcaklığı, ömür ve modül alanı tek tabloda (`MATERIAL_SPECS`) tutulur. `$/m²` fiyatları gösterge niteliğindedir ve "Malzeme Kataloğu & Maliyet" panelinden malzeme bazında değiştirilebilir (`setMaterialCostOverrides`); evrim ajanının tarayacağı malzemeler de aynı panelden seçilir. Fiyatlar ve malzeme seti proje `.json` dosyasına kaydedilir. Maliyet amacı, malzeme ömrü boyunca permeat başına membran yenileme maliyetidir (`$/m³`). Her malzemenin en iyi tasarımı popülasyonda niş olarak korunur (popülasyonun en fazla 1/3'ü), böylece alternatif malzemeler Pareto Arşivi'nde kıyaslanabilir kalır.
- **Kalibre Edilmiş Uygunluk Puanı**: Tüm amaçlar hedefe normalize, yumuşak doygunluklu skorlarla (`1 − e^(−1.897·r)`, hedefte 85 puan) değerlendirilir; giderim log-geçiş (LRV benzeri) uzayında puanlanır, yüzey hidrasyonu ve zeta Donnan dışlaması sterik geçişi çarpımsal azaltır, maliyet ham $/m² yerine birim akı başına CAPEX yoğunluğu olarak ölçülür. Böylece tasarımlar 100 puan tavanında eşitlenmez ve amaç ağırlıkları seçimi gerçekten yönlendirir.
- **Kapalı Döngü CFD Geri Bildirimi**: D2Q9-TRT çözücüden gelen iç tıkanma ve akı sapması sinyalleri doğrudan sonraki nesillerin mutasyon yönelimini yüzey eleme (*surface-sieving*) mimarisine yönlendirir.
- **5 Hazır + Özel Tesis/Laboratuvar Atık Su Profili**: Tekstil Boyahane, Petrokimya Yağlı Emülsiyon, Ağır Metal & Galvaniz, Kentsel MBR Biyoreaktör, İlaç & Kimya İnce Kolloid ve kullanıcı tanımlı özel lab profili (`TSS`, `KOİ`, ağır metal, `TDS`, sıcaklık, `TMP`, partikül çapı).
- **Proje Oturumu Kaydet / Yükle (`.json`)**: Tüm evrim geçmişi, aktif genom, atık su senaryosu, CFD sonuçları ve tesis konfigürasyonu tek dosya halinde kaydedilip geri yüklenebilir (`projectSession.ts`).
- **Endüstriyel Sertifikasyon Denetimi**: ASTM F316 gözenek üniformitesi, EPA Log Giderim Değeri (LRV), Loeb-Sourirajan deri direnci ve ISO/ASTM Sınıf A (5/5) uygunluk kontrolü.

### 2. Parametrik 3D Membran, Üretime Hazır Kartuş & Mikroyapı CAD Stüdyosu (`CAD Modeli`)
- **1:1 Baskıya ve Kullanıma Hazır Membran Kartuşu CAD (`printableMembraneCad.ts`)**: Doğrudan 3D yazıcıda basılıp laboratuvar veya tesis filtrasyon hatlarında kullanılabilen **47 mm Laboratuvar Kaseti** ve **2510 Endüstriyel Spiral-Benzeri Kartuş** modelleri; Z-Up yönelimli **Binary STL** çıktısı, 3D baskı uygunluk denetimi ve üretim şartnamesi (`.txt`) dışa aktarımı.
- **Membran Kesit Yaması & Tekil Gözenek CAD (`membraneCad.ts`)**: Aktif deri, süngerimsi alt tabaka, faz inversiyonu makro-boşlukları (`PhaseInversion_Macrovoid_Cavities`), dokusuz taşıyıcı elyaf ağı, yüzey gözenek pah halkaları, EPDM sızdırmazlık O-ringi, köşe renkli Loeb-Sourirajan tekil gözenek kesiti, elektriksel çift tabaka zeta halesi (`EDL_Zeta_Layer`) ve referans kolloid kümesi.
- **Malzeme Sınıfına Göre Üretilebilirlik ve Mekanik Stres Direnci Analizi (`materialStressAnalysis.ts`, `CadMaterialStressCard.tsx`)**: Seçili membranın **Polimer** (Gibson-Ashby), **Seramik** (Rice-Duckworth + Weibull kırılganlık) ve **Kompozit** (Halpin-Tsai fiber/nano-Al₂O₃ takviye) sınıflarına göre üretilebilirlik puanını (0–100), efektif çekme/eğilme dayanımını, işletme von Mises gerilmesini, patlama basıncını, emniyet faktörünü ve 3 sınıf yan yana kıyaslama tablosunu hesaplar.
- **3D Mikroyapısal Doku ve Yüzey Pürüzlülüğü Görsel Katmanı (`microstructureLayer.ts`)**: Seçilen malzemenin (Polimer, Seramik, Kompozit) gözenek yoğunluğunu (`gözenek/µm²`) ve yüzey pürüzlülüğünü (`Ra / Rq nm`) prosedürel yükseklik/normal haritaları ve 3D yüzey rölyefleri ile tüm CAD modlarında vurgular; yapısal STL çıktısının üçgen ve bayt saflığını %100 korur.
- **Gerçek Zamanlı Kesit ve Dışa Aktarım**: Canlı kesit oranı, tel kafes görünümü, akış kılavuzları, mikroyapı katmanı aç/kapa ve **ASCII / Binary STL** dışa aktarımı.

### 3. Canlı 3D Filtrasyon Makinesi Simülasyonu & Hibrit PLC/HMI (`Makine Simülasyonu`)
- **1:1 Üretime Hazır 3D Filtrasyon Skid CAD (`HL-UF8060-4V`)**: AISI 304 şasi, vinç kaldırma mapaları (`Skid_Lifting_Eyebolts`), 4 adet dikey 8" ASME UF basınç kazanı (V-01 canlı kesit pencereli), VFD besleme pompası, 5 pnömatik kelebek vana (`XV-101`..`XV-105`), 650 L CIP tankı, analog manometreler, rotametre, 4 katlı ikaz kulesi ve IP65 PLC panosu (`PLC_CableGland_Row`).
- **Hibrit 3D Pano & PLC/HMI Etkileşimi**: 3D sahnedeki 12" HMI ekranı, Acil Durdurma (E-Stop) butonu ve Ana Şalter doğrudan tıklanabilir; VFD afinite yasaları (`25–50 Hz`), manuel vana kilitlemeleri (*dead-head* aşırı basınç alarmı `ALM-HH-TMP`), E-Stop güvenlik kesmesi (`ALM-ESTP`) ve olay günlüğü canlı çalışır.
- **Membran-Bağlı Dinamik Simülasyon Motoru & Saha Arıza Enjeksiyonu (`machineSim.ts`)**:
  - Aktif membranın gözenek çapı, gözenekliliği, konikliği ve hidrofilikliğine bağlı **Hermia geri dönüşümlü kek + geri dönüşümsüz iç tıkanma** kinetiği.
  - **Vogel-Fulcher-Tammann (VFT)** sıcaklığa bağlı su viskozitesi `μ(T)`, anlık TMP yükselmesi, geçirgenlik düşüşü, kümülatif arıtılan su (`m³`), enerji (`kWh`), çıkış su kalitesi (`TSS / KOİ / Giderim %`) ve 650 L CIP tank seviyesi.
  - TMP ve geçirgenlik eşiklerinde otonom **Süzme → Geri Yıkama (BW) → Kimyasal CIP** PLC çevrimi ve canlı **saha arıza enjeksiyonu** (lif kırılması, şok kirlilik, pompa kavitasyonu vb.).
- **Yan Yana Canlı Kokpit & Makine İçi Parametre Arayüzü**:
  - Sol panelde canlı çalışan 3D makine (V-01 kesitindeki membran lifleri tıkanma arttıkça renk/pürüzlülük değiştirir, yarı saydam `ActiveMembrane_FoulingCakeSleeve` kek tabakası oluşur ve BW/CIP sırasında temizlenir; 3D HMI ekranı, manometreler, rotametre ve CIP tankı seviyesi eşzamanlı güncellenir).
  - Sağ panelde simülasyon hızı (`1× / 10× / 60×`), `+30 dk İlerle`, canlı çift eksenli sensör eğrisi (`TMP · Geçirgenlik · Tıkanma`) ve iki sekmeli kontrol arayüzü: **`Proses & Otomasyon`** ve makine çalışırken kartuşu anlık değiştiren **`Membran Kartuşu`**.
- **Üretim Çıktıları**: Tek tıkla 1:1 Makine **STL** ve 9 alt montajlı **Üretim Malzeme Listesi (BOM `.csv`)** dışa aktarımı.

### 4. Yüksek Sadakatli 2D Gözenek CFD Doğrulama (`CFD Doğrulama`)
- **D2Q9-TRT + AMR 2× LBM Çözücü**: Sihirli parametre $\Lambda = 3/16$ ile viskoziteden bağımsız sınır doğruluğu, akustik viskozite ölçeklemeli 2× uyarlamalı ağ sıklaştırma (AMR L1 boğaz blokları), `Hız |u|`, `Basınç ΔP` ve `Girdap` alan görselleştirmesi, hız vektörleri ve kolloid partikül takibi.
- **Kirletici Akümülasyon Grafiği**: Zamanla gözeneklerde biriken yüzey keki + iç tıkanma partikül sayısını, gözenek tıkanma oranını (%) ve özgül kirletici kütlesini (`mg/m²`) canlı çizer.
- **Tam Akış Alanı CSV Dışa Aktarımı**: Tüm L0 + AMR 2× L1 hücrelerinin 17 sütunlu fiziksel verilerini (`ux`, `uy`, `speed_mm_s`, `pressure_bar`, `vorticity_lat`, `wall_shear_pa`, `zone`, vb.), V&V üst bilgisini, Türkçe Excel (`;` + UTF-8 BOM) uyumluluğunu ve partikül/tıkanma serisi CSV çıktısını destekler.

### 5. Pareto Arşivi (`Pareto Arşivi`)
- Evrimleşmiş popülasyonun tüm Pareto cephesini akı, giderim, tıkanma direnci, özgül enerji (SEC), emniyet faktörü (SF) ve ISO/ASTM Sınıf A durumuna göre karşılaştırır ve tek tıkla CFD doğrulamasına gönderir.

### 6. Endüstriyel Tesis Dijital İkizi & Finansal Projeksiyon (`Tesis İkizi`)
- **Tam Hat Proses Simülasyonu**: Hat içi koagülasyon (`PAC / FeCl₃`), UF membran kademesi, NF/RO ağır metal parlatma kademesi, geri yıkama ve CIP döngüleri; SKKY deşarj ve proses geri kullanım denetimi.
- **Gözenek Yorgunluk Analizi (Beklenen Ömür — Gün)**: Palmgren-Miner kümülatif hasar modeli ile tıkanma, kimyasal CIP yıpranması ve mekanik/basınç yorgunluğunu birleştirerek seçili membranın beklenen ömrünü gün cinsinden hesaplar; 3 kirlilik yükü senaryosu (`0.7×`, `1.0×`, `2.2×`) ve bütünlük bozunma eğrisini sunar.
- **Finansal Projeksiyon — 1 Yıllık OPEX & Yatırım Geri Dönüşü (ROI) (`financialProjection.ts`, `FinancialProjectionCard.tsx`)**: Gözenek yorgunluğu kaynaklı beklenen membran ömrünü (yıllık membran yenileme rezervi) ve canlı özgül enerji tüketimini (kWh/m³) doğrudan birleştirerek 1 yıllık toplam OPEX, aylık/birim maliyet (`$/m³`), tahmini geri dönüş süresi (yıl/ay), 1. yıl ROI %, 12 aylık kümülatif OPEX–su kazancı grafiği ve elektrik tarifesi (`+%25`) ile ağır kirlilik şoku duyarlılık matrisini canlı hesaplar.
- **Tek Membran Ömrü Kaynağı**: Gözenek Yorgunluk Analizi'nin (Palmgren-Miner) hesapladığı ömür; CapEx/OpEx, NPV, kapasite ölçekleme, Pareto kıyaslaması ve 1 yıllık Finansal Projeksiyon'da ortak kullanılır (`PlantEconomicsInputs.membraneLifetimeYearsOverride`).
- **Non-Lineer Kapasite Ölçekleme & Çok Yıllı CapEx/OpEx**: Günlük işleme kapasitesini (`500 – 10.000 m³/gün`) değiştiren kaydırıcı, **Altı-Onda (Six-Tenths) ölçek ekonomisi** eğrileri ve 5/10/15 yıllık NPV/amortisman analizi; tüm tesis verisi tek tıkla `.json` rapor olarak dışa aktarılır.

---

## Proje Dizin Yapısı

```text
├── index.html
├── metadata.json
├── package.json
├── vite.config.ts
└── src/
    ├── App.tsx                                 # Ana uygulama kabuğu ve 6 laboratuvar sekmesi
    ├── main.tsx                                # React giriş noktası
    ├── index.css                               # Tailwind CSS v4 yapılandırması
    ├── utils/
    │   └── projectSession.ts                   # Proje oturumu JSON kaydetme / yükleme doğrulayıcısı
    ├── cad/
    │   ├── membraneCad.ts                      # Parametrik 3D Membran Yaması & Tekil Gözenek CAD + STL
    │   ├── printableMembraneCad.ts             # 1:1 3D baskıya hazır 47mm kaset & 2510 kartuş CAD + Binary STL
    │   ├── microstructureLayer.ts              # Polimer/Seramik/Kompozit 3D mikroyapı & pürüzlülük görsel katmanı
    │   └── filtrationMachineCad.ts             # 1:1 3D Filtrasyon Makinesi CAD + 3D HMI + BOM CSV
    ├── physics/
    │   ├── types.ts                            # Ortak mühendislik & simülasyon veri tipleri
    │   ├── lowFidelity.ts                      # Darcy/Loeb-Sourirajan, Ferry giderim, ASTM/EPA denetimi
    │   ├── geneticAgent.ts                     # Memetik NSGA-II + LHS + CFD-güdümlü evrim motoru
    │   ├── cfdSolver.ts                        # D2Q9-TRT + AMR 2× LBM CFD çözücü + CSV dışa aktarım
    │   ├── materialStressAnalysis.ts           # Polimer/Seramik/Kompozit üretilebilirlik & stres analizi
    │   ├── machinePlc.ts                       # IP65 PLC/HMI, VFD afinite yasaları & vana interlock mantığı
    │   ├── machineSim.ts                       # Membran-bağlı dinamik makine simülasyonu & arıza enjeksiyonu
    │   ├── plantTwin.ts                        # Tesis ikizi, CapEx/OpEx ölçekleme & gözenek yorgunluğu
    │   ├── financialProjection.ts              # Ömür & enerji tabanlı 1 yıllık OPEX ve ROI projeksiyon motoru
    │   └── physics.test.ts                     # 32 kapsamlı fizik, matematik, CFD, CAD, finans ve makine testi
    └── components/
        ├── LabControlPanel.tsx                 # Atık su profili, özel lab girişi, oturum & 9B genom kontrolleri
        ├── EvolutionCharts.tsx                 # Evrimsel yakınsama ve Pareto cephesi grafikleri
        ├── CadStudioView.tsx                   # 3D Membran, 1:1 Kartuş, Mikroyapı & Malzeme CAD stüdyosu
        ├── CadViewport3D.tsx                   # Three.js membran CAD + 3D mikroyapı katmanı sahnesi
        ├── CadMaterialStressCard.tsx           # Malzeme bazlı üretilebilirlik & mekanik stres analiz kartı
        ├── MachineCadStudioView.tsx            # Yan yana canlı 3D makine simülasyonu kokpiti
        ├── MachineCadViewport3D.tsx            # Three.js canlı 1:1 makine + raycast 3D pano + kek efekti
        ├── MachineSimControlPanel.tsx          # Makine içi proses/membran/arıza arayüzü & canlı sensör grafiği
        ├── MachinePlcHmiConsole.tsx            # Hibrit 12" IP65 PLC/HMI operatör konsolu
        ├── CfdCanvas.tsx                       # 2D CFD akış alanı, vektör, AMR ağı & partikül tuvali
        ├── CfdValidationView.tsx               # CFD doğrulama, V&V denetimi & CSV export arayüzü
        ├── PollutantAccumulationChart.tsx      # Zamanla kirletici akümülasyon & tıkanma grafiği
        ├── ParetoArchiveView.tsx               # Popülasyon ve Pareto arşivi tablosu
        ├── PlantDigitalTwinView.tsx            # Tesis dijital ikizi ana görünümü
        ├── PoreFatigueCard.tsx                 # Gözenek yorgunluk analizi & gün cinsinden ömür kartı
        ├── FinancialProjectionCard.tsx         # 1 yıllık OPEX, ROI geri dönüş & duyarlılık projeksiyon kartı
        ├── CapacityScalingChart.tsx            # Non-lineer günlük kapasite vs CapEx/OpEx grafiği
        └── CapexOpexPanel.tsx                  # Çok yıllı CapEx/OpEx, NPV & enerji projeksiyon paneli
```

---

## Kurulum ve Çalıştırma (Yerel)

Uygulama tamamen istemci tarafında çalışır; herhangi bir API anahtarı, veritabanı veya harici sunucu gerektirmez.

### Gereksinimler
- **Node.js 20.19+** (veya **22+**)
- **npm**

### Komutlar

```bash
# Bağımlılıkları yükle
npm install

# Geliştirme sunucusunu başlat (http://localhost:3000)
npm run dev

# TypeScript tip kontrolü
npm run lint

# Üretim derlemesi (Vite build)
npm run build

# 32 birim testlik fizik, matematik, CFD, CAD, finans ve makine doğrulama paketi
npx tsx --test src/physics/physics.test.ts
```

---

## Doğrulama ve Test Özeti

- **Birim Testleri (`src/physics/physics.test.ts`)**: 32/32 test başarılı (11 malzemelik katalog, kullanıcı maliyet override'ı, sıcaklık kapısı, GA malzeme alt kümesi, oturum geri yükleme, yumuşak doygunluklu kalibre puanlama, μ+λ NSGA-II çevresel seçim, Deb kısıt-baskınlığı ile uygun-öncelikli NSGA-II sıralaması, yorgunluk tabanlı tek membran ömrünün CapEx/OpEx–Finansal Projeksiyon tutarlılığı, Ferry sterik giderim, Darcy/Loeb-Sourirajan fiziği, Memetik NSGA-II + LHS + CFD geri bildirimi, D2Q9-TRT AMR 2× CFD ve CSV dışa aktarımı, 3D Membran & 1:1 Baskıya Hazır Kartuş / Makine CAD/STL/BOM, 3D Mikroyapı katmanı ve STL değişmezliği, Polimer/Seramik/Kompozit üretilebilirlik ve mekanik stres analizi, Hibrit PLC/HMI güvenlik kilitlemeleri, Saha Arıza Enjeksiyonu, Matematiksel/Boyutsal Doğrulama Denetimi, Non-Lineer CapEx/OpEx ölçekleme, Gözenek Yorgunluk Analizi ve 1 Yıllık OPEX & ROI Finansal Projeksiyonu).
- **Derleme ve Tip Güvenliği**: `tsc --noEmit` ve `vite build` sıfır hata ile geçer.
- **Uçtan Uca Tarayıcı Doğrulaması**: Tüm 6 sekme (`Evrim Motoru`, `CAD Modeli`, `Makine Simülasyonu`, `CFD Doğrulama`, `Pareto Arşivi`, `Tesis İkizi`) sıfır konsol hatası ve sıfır çalışma zamanı istisnası ile doğrulanmıştır.
