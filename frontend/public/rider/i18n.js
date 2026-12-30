/* Delivery partner app in English, Telugu and Hindi. PL.tr(text) gives the text in the partner's language (English when a
   line has no translation yet). The choice is kept on this phone; the first time the app opens it asks once. Order codes,
   amounts, restaurant names and addresses stay as they are. */
(function () {
  const KEY = 'pl.lang.rider', LANGS = [['en', 'English', 'EN'], ['te', 'తెలుగు', 'తె'], ['hi', 'हिंदी', 'हि']];
  let lang = 'en'; try { lang = localStorage.getItem(KEY) || 'en'; } catch { /* private mode */ }
  if (!LANGS.some(([k]) => k === lang)) lang = 'en';
  // English: [Telugu, Hindi]. {n}, {x} ... are filled in by PL.tr(text, { n: ... }).
  const D = {
    // ---- navigation, titles
    'Deliveries': ['డెలివరీలు', 'डिलीवरी'], 'Earnings': ['సంపాదన', 'कमाई'], 'Account': ['ఖాతా', 'खाता'], 'Delivery': ['డెలివరీ', 'डिलीवरी'],
    'My application': ['నా దరఖాస్తు', 'मेरा आवेदन'], 'Language': ['భాష', 'भाषा'], 'Choose your language': ['మీ భాషను ఎంచుకోండి', 'अपनी भाषा चुनें'],
    'You can change it any time from the top of the screen.': ['స్క్రీన్ పైభాగం నుండి ఎప్పుడైనా మార్చుకోవచ్చు.', 'आप इसे कभी भी स्क्रीन के ऊपर से बदल सकते हैं।'],
    'Online': ['ఆన్‌లైన్', 'ऑनलाइन'], 'Offline': ['ఆఫ్‌లైన్', 'ऑफ़लाइन'], 'Back': ['వెనక్కి', 'वापस'], 'OK': ['సరే', 'ठीक है'], 'Close': ['మూసివేయి', 'बंद करें'],
    // ---- home
    'Hi {n}': ['నమస్తే {n}', 'नमस्ते {n}'], 'Pakka Local partner': ['పక్కా లోకల్ భాగస్వామి', 'पक्का लोकल पार्टनर'],
    'You’re online': ['మీరు ఆన్‌లైన్‌లో ఉన్నారు', 'आप ऑनलाइन हैं'], 'You’re offline': ['మీరు ఆఫ్‌లైన్‌లో ఉన్నారు', 'आप ऑफ़लाइन हैं'],
    'Looking for orders near you…': ['మీ దగ్గర ఆర్డర్ల కోసం చూస్తున్నాం…', 'आपके पास ऑर्डर ढूंढ रहे हैं…'],
    'Finish your delivery. Orders on your way still arrive.': ['మీ డెలివరీ పూర్తి చేయండి. మీ దారిలో ఉన్న ఆర్డర్లు ఇంకా వస్తాయి.', 'अपनी डिलीवरी पूरी करें। आपके रास्ते के ऑर्डर अब भी आएंगे।'],
    'Go online to start receiving orders.': ['ఆర్డర్లు పొందడానికి ఆన్‌లైన్‌కి వెళ్ళండి.', 'ऑर्डर पाने के लिए ऑनलाइन जाएं।'],
    'Go online': ['ఆన్‌లైన్‌కి వెళ్ళండి', 'ऑनलाइन जाएं'], 'Go offline': ['ఆఫ్‌లైన్‌కి వెళ్ళండి', 'ऑफ़लाइन जाएं'],
    'Today': ['ఈరోజు', 'आज'], 'Trips today': ['ఈరోజు ట్రిప్పులు', 'आज की ट्रिप'], 'Last 7 days': ['గత 7 రోజులు', 'पिछले 7 दिन'], 'Active now': ['ఇప్పుడు జరుగుతున్నవి', 'अभी चल रहे'],
    'Keep this screen open. New orders ring and appear here.': ['ఈ స్క్రీన్ తెరిచి ఉంచండి. కొత్త ఆర్డర్లు రింగ్ అయి ఇక్కడ కనిపిస్తాయి.', 'यह स्क्रीन खुली रखें। नए ऑर्डर बजेंगे और यहां दिखेंगे।'],
    'No active deliveries': ['ప్రస్తుతం డెలివరీలు లేవు', 'अभी कोई डिलीवरी नहीं'],
    'Available orders': ['అందుబాటులో ఉన్న ఆర్డర్లు', 'उपलब्ध ऑर्डर'], 'Orders on your way': ['మీ దారిలో ఉన్న ఆర్డర్లు', 'आपके रास्ते के ऑर्डर'],
    'You can add another order if it’s on your way (restaurant and drop-off within {x} km of your current delivery).': ['మీ దారిలో ఉంటే (రెస్టారెంట్, డెలివరీ చోటు మీ ప్రస్తుత డెలివరీకి {x} కి.మీ లోపు) ఇంకో ఆర్డర్ తీసుకోవచ్చు.', 'अगर रास्ते में हो (रेस्टोरेंट और ड्रॉप आपकी मौजूदा डिलीवरी से {x} कि.मी. के अंदर) तो एक और ऑर्डर ले सकते हैं।'],
    'No orders here.': ['ఇక్కడ ఆర్డర్లు లేవు.', 'यहां कोई ऑर्डर नहीं।'],
    'You’re the only delivery partner online.': ['ఆన్‌లైన్‌లో మీరు ఒక్కరే డెలివరీ భాగస్వామి.', 'अभी ऑनलाइन आप अकेले डिलीवरी पार्टनर हैं।'],
    'Please accept every order. You can take as many as you want at once.': ['దయచేసి ప్రతి ఆర్డర్‌ను అంగీకరించండి. ఒకేసారి ఎన్నైనా తీసుకోవచ్చు.', 'कृपया हर ऑर्डर स्वीकार करें। आप एक साथ जितने चाहें ले सकते हैं।'],
    // ---- verification gate
    'Finish your application to start delivering.': ['డెలివరీ మొదలుపెట్టడానికి మీ దరఖాస్తు పూర్తి చేయండి.', 'डिलीवरी शुरू करने के लिए अपना आवेदन पूरा करें।'],
    '{x} items still needed.': ['ఇంకా {x} అవసరం.', 'अभी {x} चीज़ें बाकी हैं।'],
    'Pakka Local is checking your application. You cannot receive deliveries until it is approved.': ['పక్కా లోకల్ మీ దరఖాస్తును తనిఖీ చేస్తోంది. ఆమోదం వచ్చే వరకు డెలివరీలు రావు.', 'पक्का लोकल आपका आवेदन जांच रहा है। मंज़ूरी तक डिलीवरी नहीं मिलेंगी।'],
    'Pakka Local asked you to correct some details.': ['కొన్ని వివరాలు సరిచేయమని పక్కా లోకల్ కోరింది.', 'पक्का लोकल ने कुछ जानकारी सुधारने को कहा है।'],
    'Please update your application. You can finish deliveries you already have, but you will not get new ones until it is approved.': ['దయచేసి మీ దరఖాస్తును నవీకరించండి. ఉన్న డెలివరీలు పూర్తి చేయవచ్చు, ఆమోదం వచ్చే వరకు కొత్తవి రావు.', 'कृपया अपना आवेदन अपडेट करें। मौजूदा डिलीवरी पूरी कर सकते हैं, मंज़ूरी तक नई नहीं मिलेंगी।'],
    'Your application was not approved.': ['మీ దరఖాస్తు ఆమోదించబడలేదు.', 'आपका आवेदन मंज़ूर नहीं हुआ।'],
    'Your account is suspended until {x}. You can go online again after that.': ['మీ ఖాతా {x} వరకు నిలిపివేయబడింది. ఆ తర్వాత మళ్ళీ ఆన్‌లైన్‌కి రావచ్చు.', 'आपका खाता {x} तक निलंबित है। उसके बाद फिर ऑनलाइन आ सकते हैं।'],
    'Your account is suspended. Contact Pakka Local.': ['మీ ఖాతా నిలిపివేయబడింది. పక్కా లోకల్‌ను సంప్రదించండి.', 'आपका खाता निलंबित है। पक्का लोकल से संपर्क करें।'],
    'Continue my application': ['నా దరఖాస్తు కొనసాగించు', 'मेरा आवेदन जारी रखें'], 'View my application': ['నా దరఖాస్తు చూడండి', 'मेरा आवेदन देखें'],
    // ---- new order alert
    'New order!': ['కొత్త ఆర్డర్!', 'नया ऑर्डर!'], 'New order {i} of {n}': ['కొత్త ఆర్డర్ {i} / {n}', 'नया ऑर्डर {i} / {n}'],
    '{n} orders waiting': ['{n} ఆర్డర్లు వేచి ఉన్నాయి', '{n} ऑर्डर इंतज़ार में'], '1 order waiting': ['1 ఆర్డర్ వేచి ఉంది', '1 ऑर्डर इंतज़ार में'], 'Show': ['చూపించు', 'दिखाएं'],
    'You earn': ['మీ సంపాదన', 'आपकी कमाई'], 'Swipe to accept': ['అంగీకరించడానికి స్వైప్ చేయండి', 'स्वीकार करने के लिए स्वाइप करें'],
    'Accept': ['అంగీకరించండి', 'स्वीकार करें'], 'Accepting…': ['అంగీకరిస్తున్నాం…', 'स्वीकार हो रहा है…'], 'Not now': ['ఇప్పుడు కాదు', 'अभी नहीं'],
    'Minimise': ['చిన్నది చేయి', 'छोटा करें'], 'Previous order': ['ముందు ఆర్డర్', 'पिछला ऑर्डर'], 'Next order': ['తర్వాత ఆర్డర్', 'अगला ऑर्डर'],
    'Address, phone and map open after you accept.': ['అంగీకరించిన తర్వాత చిరునామా, ఫోన్, మ్యాప్ కనిపిస్తాయి.', 'स्वीकार करने के बाद पता, फ़ोन और मैप खुलेंगे।'],
    'Tap to turn on the alert sound': ['అలర్ట్ శబ్దం కోసం నొక్కండి', 'अलर्ट आवाज़ चालू करने के लिए टैप करें'],
    'Pickup': ['పికప్', 'पिकअप'], 'Drop-off': ['డెలివరీ చోటు', 'ड्रॉप'], '{n} items': ['{n} వస్తువులు', '{n} आइटम'], '1 item': ['1 వస్తువు', '1 आइटम'],
    'expected ~{x}': ['~{x} కి అంచనా', 'लगभग {x} तक'], 'Customer': ['కస్టమర్', 'ग्राहक'],
    'On your way': ['మీ దారిలోనే', 'आपके रास्ते में'], 'restaurant {a} km and drop-off {b} km from your current delivery': ['మీ ప్రస్తుత డెలివరీ నుండి రెస్టారెంట్ {a} కి.మీ, డెలివరీ చోటు {b} కి.మీ', 'मौजूदा डिलीवरी से रेस्टोरेंट {a} कि.मी. और ड्रॉप {b} कि.मी.'],
    'Base Delivery Payout': ['ప్రాథమిక డెలివరీ చెల్లింపు', 'बेस डिलीवरी भुगतान'], 'Short-trip guarantee': ['చిన్న ట్రిప్ హామీ', 'छोटी ट्रिप गारंटी'], 'Total you earn': ['మీకు మొత్తం', 'आपकी कुल कमाई'],
    'Includes short-trip guarantee': ['చిన్న ట్రిప్ హామీతో కలిపి', 'छोटी ट्रिप गारंटी सहित'], 'Includes {x}': ['{x} కలిపి', '{x} सहित'],
    'Ride to the restaurant ({d})': ['రెస్టారెంట్ వరకు ప్రయాణం ({d})', 'रेस्टोरेंट तक की राइड ({d})'],
    'Includes {x} for your {d} ride to the restaurant': ['రెస్టారెంట్ వరకు మీ {d} ప్రయాణానికి {x} కలిపి', 'रेस्टोरेंट तक आपकी {d} राइड के {x} सहित'],
    'Turn on location to also get paid for the ride to the restaurant.': ['రెస్టారెంట్ వరకు ప్రయాణానికి కూడా చెల్లింపు పొందడానికి లొకేషన్ ఆన్ చేయండి.', 'रेस्टोरेंट तक की राइड का भी भुगतान पाने के लिए लोकेशन चालू करें।'],
    // ---- turning down
    'Why not this one?': ['ఇది ఎందుకు వద్దు?', 'यह क्यों नहीं?'], 'Pick a reason. Pakka Local uses it to send better orders.': ['ఒక కారణం ఎంచుకోండి. మంచి ఆర్డర్లు పంపడానికి ఇది సహాయపడుతుంది.', 'एक कारण चुनें। इससे बेहतर ऑर्डर भेजने में मदद मिलती है।'],
    'Too far': ['చాలా దూరం', 'बहुत दूर'], 'Payout too low': ['చెల్లింపు తక్కువ', 'भुगतान कम है'], 'Busy with another order': ['ఇంకో ఆర్డర్‌తో బిజీ', 'दूसरे ऑर्डर में व्यस्त'], 'Taking a break': ['విరామం తీసుకుంటున్నా', 'आराम कर रहा हूं'],
    'Vehicle or fuel problem': ['వాహనం / పెట్రోల్ సమస్య', 'गाड़ी या पेट्रोल की समस्या'], 'Bad weather / unsafe': ['వాతావరణం బాగాలేదు / ప్రమాదకరం', 'खराब मौसम / असुरक्षित'], 'Other': ['ఇతర', 'अन्य'],
    'Details': ['వివరాలు', 'विवरण'], '(needed for “Other”)': ['(“ఇతర” కి అవసరం)', '(“अन्य” के लिए ज़रूरी)'], 'e.g. tyre puncture': ['ఉదా: టైర్ పంక్చర్', 'जैसे: टायर पंचर'],
    'Back to order': ['ఆర్డర్‌కి వెనక్కి', 'ऑर्डर पर वापस'], 'Turn down': ['వద్దు', 'मना करें'], 'Pick a reason.': ['ఒక కారణం ఎంచుకోండి.', 'एक कारण चुनें।'], 'Write the reason in a few words.': ['కారణం కొన్ని మాటల్లో రాయండి.', 'कारण कुछ शब्दों में लिखें।'],
    // ---- delivering
    'Accepted': ['అంగీకరించారు', 'स्वीकार'], 'Picked up': ['తీసుకున్నారు', 'पिकअप हुआ'], 'Delivered': ['అందించారు', 'डिलीवर'],
    'Step {i} of 3': ['దశ {i} / 3', 'चरण {i} / 3'], 'Go to the restaurant': ['రెస్టారెంట్‌కి వెళ్ళండి', 'रेस्टोरेंट जाएं'], 'Collect the order': ['ఆర్డర్ తీసుకోండి', 'ऑर्डर लें'], 'Deliver to the customer': ['కస్టమర్‌కి అందించండి', 'ग्राहक को दें'],
    'Navigate': ['దారి చూపించు', 'रास्ता देखें'], 'Call': ['కాల్', 'कॉल'], 'Chat': ['చాట్', 'चैट'], 'Message customer': ['కస్టమర్‌కి మెసేజ్', 'ग्राहक को मैसेज'],
    '{n} new messages': ['{n} కొత్త మెసేజ్‌లు', '{n} नए मैसेज'], '1 new message': ['1 కొత్త మెసేజ్', '1 नया मैसेज'],
    'The kitchen is preparing. Enter the pickup code here when it’s ready.': ['వంట జరుగుతోంది. సిద్ధమయ్యాక పికప్ కోడ్ ఇక్కడ నమోదు చేయండి.', 'खाना बन रहा है। तैयार होने पर पिकअप कोड यहां डालें।'],
    'Items to collect': ['తీసుకోవాల్సిన వస్తువులు', 'लेने वाले आइटम'], 'Hand over these items': ['ఈ వస్తువులు అందించండి', 'ये आइटम दें'], '{n} total': ['మొత్తం {n}', 'कुल {n}'],
    'Cross-check these with the restaurant before entering the pickup code.': ['పికప్ కోడ్ నమోదు చేసే ముందు రెస్టారెంట్‌తో సరిచూసుకోండి.', 'पिकअप कोड डालने से पहले रेस्टोरेंट से मिलान करें।'],
    'Ask the restaurant for the pickup code': ['రెస్టారెంట్‌ను పికప్ కోడ్ అడగండి', 'रेस्टोरेंट से पिकअप कोड मांगें'], 'Ask the customer for the delivery code': ['కస్టమర్‌ను డెలివరీ కోడ్ అడగండి', 'ग्राहक से डिलीवरी कोड मांगें'],
    'Confirm pickup': ['పికప్ నిర్ధారించండి', 'पिकअप पक्का करें'], 'Complete delivery': ['డెలివరీ పూర్తి చేయండి', 'डिलीवरी पूरी करें'],
    'Order details': ['ఆర్డర్ వివరాలు', 'ऑर्डर विवरण'], 'Items': ['వస్తువులు', 'आइटम'], 'Instructions': ['సూచనలు', 'निर्देश'], 'Address details': ['చిరునామా వివరాలు', 'पते का विवरण'], 'Your payout': ['మీ చెల్లింపు', 'आपका भुगतान'],
    'Block': ['బ్లాక్', 'ब्लॉक'], 'Floor': ['అంతస్తు', 'मंज़िल'], 'Room': ['గది', 'कमरा'], 'Gate / entrance': ['గేట్ / ప్రవేశం', 'गेट / प्रवेश'], 'Landmark': ['గుర్తు', 'लैंडमार्क'],
    'NAVIGATE IN GOOGLE MAPS': ['గూగుల్ మ్యాప్స్‌లో దారి', 'गूगल मैप्स में रास्ता'], 'Copy GPS': ['GPS కాపీ', 'GPS कॉपी'], 'Copy link': ['లింక్ కాపీ', 'लिंक कॉपी'], 'Call customer': ['కస్టమర్‌కి కాల్', 'ग्राहक को कॉल'],
    'This order has no usable GPS point. Call the customer for directions.': ['ఈ ఆర్డర్‌కి GPS లేదు. దారి కోసం కస్టమర్‌కి కాల్ చేయండి.', 'इस ऑर्डर में GPS नहीं है। रास्ते के लिए ग्राहक को कॉल करें।'],
    'Exact address, phone number and instructions appear after you accept.': ['అంగీకరించిన తర్వాత పూర్తి చిరునామా, ఫోన్, సూచనలు కనిపిస్తాయి.', 'स्वीकार करने के बाद पूरा पता, फ़ोन और निर्देश दिखेंगे।'],
    'you earn': ['మీ సంపాదన', 'आपकी कमाई'], 'Customer expects ~{x}': ['కస్టమర్ ~{x} కి ఆశిస్తున్నారు', 'ग्राहक लगभग {x} तक इंतज़ार में'],
    'Your delivery': ['మీ డెలివరీ', 'आपकी डिलीवरी'], 'Open delivery steps': ['డెలివరీ దశలు తెరవండి', 'डिलीवरी के चरण खोलें'],
    'This delivery is no longer available.': ['ఈ డెలివరీ ఇక అందుబాటులో లేదు.', 'यह डिलीवरी अब उपलब्ध नहीं है।'], 'See my deliveries': ['నా డెలివరీలు చూడండి', 'मेरी डिलीवरी देखें'],
    'Enter all 4 digits of the code.': ['కోడ్‌లోని 4 అంకెలు నమోదు చేయండి.', 'कोड के चारों अंक डालें।'],
    'Delivered!': ['డెలివరీ అయింది!', 'डिलीवर हो गया!'], '{x} added to your earnings.': ['{x} మీ సంపాదనలో చేరింది.', '{x} आपकी कमाई में जुड़ गए।'], 'Earnings added to your balance.': ['సంపాదన మీ బ్యాలెన్స్‌లో చేరింది.', 'कमाई आपके बैलेंस में जुड़ गई।'],
    'Order accepted': ['ఆర్డర్ అంగీకరించారు', 'ऑर्डर स्वीकार हुआ'], 'Pickup confirmed': ['పికప్ నిర్ధారించబడింది', 'पिकअप पक्का हुआ'],
    'You are online': ['మీరు ఆన్‌లైన్‌లో ఉన్నారు', 'आप ऑनलाइन हैं'], 'You are offline': ['మీరు ఆఫ్‌లైన్‌లో ఉన్నారు', 'आप ऑफ़लाइन हैं'],
    // ---- location
    'Turn on Location': ['లొకేషన్ ఆన్ చేయండి', 'लोकेशन चालू करें'], 'Your phone’s Location (GPS) is off. Turn it on in quick settings, then go online.': ['మీ ఫోన్ లొకేషన్ (GPS) ఆఫ్‌లో ఉంది. క్విక్ సెట్టింగ్స్‌లో ఆన్ చేసి ఆన్‌లైన్‌కి వెళ్ళండి.', 'आपके फ़ोन की लोकेशन (GPS) बंद है। क्विक सेटिंग्स में चालू करके ऑनलाइन जाएं।'],
    'Allow location': ['లొకేషన్ అనుమతించండి', 'लोकेशन की अनुमति दें'], 'Location is blocked': ['లొకేషన్ బ్లాక్ అయింది', 'लोकेशन ब्लॉक है'], 'Open settings': ['సెట్టింగ్స్ తెరవండి', 'सेटिंग्स खोलें'],
    'Outside the delivery area': ['డెలివరీ ప్రాంతం బయట', 'डिलीवरी क्षेत्र से बाहर'], '{x} — you are offline': ['{x} — మీరు ఆఫ్‌లైన్‌లో ఉన్నారు', '{x} — आप ऑफ़लाइन हैं'],
    'Pakka Rider needs location permission (“Allow all the time” is best) to show you offers and share delivery progress.': ['ఆర్డర్లు చూపించడానికి, డెలివరీ స్థితి పంచుకోవడానికి లొకేషన్ అనుమతి కావాలి (“ఎల్లప్పుడూ అనుమతించు” మంచిది).', 'ऑर्डर दिखाने और डिलीवरी की जानकारी देने के लिए लोकेशन अनुमति चाहिए (“हमेशा अनुमति दें” सबसे अच्छा)।'],
    'You chose not to share location. Allow it to go online.': ['మీరు లొకేషన్ ఇవ్వలేదు. ఆన్‌లైన్‌కి వెళ్ళాలంటే అనుమతించండి.', 'आपने लोकेशन नहीं दी। ऑनलाइन जाने के लिए अनुमति दें।'],
    // ---- earnings
    'Earned today': ['ఈరోజు సంపాదన', 'आज की कमाई'], 'deliveries completed': ['డెలివరీలు పూర్తయ్యాయి', 'डिलीवरी पूरी'], 'How payouts work': ['చెల్లింపులు ఎలా జరుగుతాయి', 'भुगतान कैसे होता है'],
    'Request a cashout from your available balance. Pakka Local reviews each request and pays it to your UPI or bank account; the payment reference and proof appear below once it is paid.': ['మీ బ్యాలెన్స్ నుండి క్యాష్‌అవుట్ అడగండి. పక్కా లోకల్ తనిఖీ చేసి మీ UPI లేదా బ్యాంక్‌కి చెల్లిస్తుంది; చెల్లించాక రిఫరెన్స్, రుజువు కింద కనిపిస్తాయి.', 'अपने बैलेंस से कैशआउट मांगें। पक्का लोकल जांच कर आपके UPI या बैंक में भुगतान करता है; भुगतान के बाद रेफ़रेंस और सबूत नीचे दिखेंगे।'],
    'Request cashout': ['క్యాష్‌అవుట్ అడగండి', 'कैशआउट मांगें'], 'Cashouts': ['క్యాష్‌అవుట్‌లు', 'कैशआउट'], 'Completed deliveries': ['పూర్తయిన డెలివరీలు', 'पूरी हुई डिलीवरी'], 'Show more': ['మరిన్ని చూపించు', 'और दिखाएं'], 'Show less': ['తక్కువ చూపించు', 'कम दिखाएं'], '{n} of {x}': ['{x}లో {n}', '{x} में से {n}'], 'No deliveries yet.': ['ఇంకా డెలివరీలు లేవు.', 'अभी तक कोई डिलीवरी नहीं।'],
    'Available to cash out': ['క్యాష్‌అవుట్‌కి అందుబాటులో', 'कैशआउट के लिए उपलब्ध'], 'Pending cashout': ['పెండింగ్ క్యాష్‌అవుట్', 'बाकी कैशआउट'], 'Paid out': ['చెల్లించినది', 'भुगतान हुआ'], 'Total earned': ['మొత్తం సంపాదన', 'कुल कमाई'],
    'No cashout requests yet.': ['ఇంకా క్యాష్‌అవుట్ అభ్యర్థనలు లేవు.', 'अभी कोई कैशआउट अनुरोध नहीं।'], 'Amount (₹)': ['మొత్తం (₹)', 'राशि (₹)'], 'Payout method': ['చెల్లింపు విధానం', 'भुगतान का तरीका'],
    'UPI ID or bank account + IFSC': ['UPI ID లేదా బ్యాంక్ ఖాతా + IFSC', 'UPI ID या बैंक खाता + IFSC'], 'Submit request': ['అభ్యర్థన పంపండి', 'अनुरोध भेजें'], 'Cashout requested': ['క్యాష్‌అవుట్ అడిగారు', 'कैशआउट मांगा गया'],
    '{n} files': ['{n} ఫైళ్లు', '{n} फ़ाइलें'], 'Open PDF': ['PDF తెరవండి', 'PDF खोलें'], 'Could not open the file.': ['ఫైల్ తెరవలేకపోయాం.', 'फ़ाइल नहीं खुल सकी।'],
    'View payment proof': ['చెల్లింపు రుజువు చూడండి', 'भुगतान का सबूत देखें'], 'Payment proof': ['చెల్లింపు రుజువు', 'भुगतान का सबूत'], 'Bank transfer': ['బ్యాంక్ బదిలీ', 'बैंक ट्रांसफ़र'],
    // ---- account and application
    'Verification status': ['ధృవీకరణ స్థితి', 'सत्यापन स्थिति'], 'Message from Pakka Local:': ['పక్కా లోకల్ సందేశం:', 'पक्का लोकल का संदेश:'],
    'Application not submitted': ['దరఖాస్తు పంపలేదు', 'आवेदन जमा नहीं हुआ'], 'Pending verification': ['ధృవీకరణ పెండింగ్', 'सत्यापन बाकी'], 'Approved': ['ఆమోదించబడింది', 'मंज़ूर'], 'Rejected': ['తిరస్కరించబడింది', 'अस्वीकार'],
    'Corrections requested': ['సవరణలు కోరారు', 'सुधार मांगे गए'], 'Suspended': ['నిలిపివేయబడింది', 'निलंबित'], 'Re-verification required': ['మళ్ళీ ధృవీకరణ అవసరం', 'दोबारा सत्यापन ज़रूरी'],
    'Paid': ['చెల్లించబడింది', 'भुगतान हुआ'], 'Pending': ['పెండింగ్', 'बाकी'],
    'Fill in every section and submit. Your progress is saved automatically, so you can stop and come back later.': ['ప్రతి విభాగం నింపి పంపండి. మీ పని ఆటోమేటిక్‌గా సేవ్ అవుతుంది, తర్వాత కొనసాగించవచ్చు.', 'हर हिस्सा भरें और जमा करें। आपका काम अपने आप सेव होता है, बाद में जारी रख सकते हैं।'],
    'Thank you. Pakka Local is checking your documents. You will get delivery offers only after approval.': ['ధన్యవాదాలు. పక్కా లోకల్ మీ పత్రాలు తనిఖీ చేస్తోంది. ఆమోదం తర్వాతే ఆర్డర్లు వస్తాయి.', 'धन्यवाद। पक्का लोकल आपके दस्तावेज़ जांच रहा है। मंज़ूरी के बाद ही ऑर्डर मिलेंगे।'],
    'You are verified. Go online from the Deliveries tab to receive delivery offers.': ['మీరు ధృవీకరించబడ్డారు. ఆర్డర్ల కోసం డెలివరీలు ట్యాబ్ నుండి ఆన్‌లైన్‌కి వెళ్ళండి.', 'आप सत्यापित हैं। ऑर्डर के लिए डिलीवरी टैब से ऑनलाइन जाएं।'],
    'Pakka Local asked you to correct the items marked below. Update them and submit again.': ['కింద గుర్తించిన వాటిని సరిచేయమని పక్కా లోకల్ కోరింది. సరిచేసి మళ్ళీ పంపండి.', 'पक्का लोकल ने नीचे चिह्नित चीज़ें सुधारने को कहा है। सुधार कर फिर जमा करें।'],
    'Your application was not approved. Contact Pakka Local if you think this is a mistake.': ['మీ దరఖాస్తు ఆమోదించబడలేదు. పొరపాటు అనుకుంటే పక్కా లోకల్‌ను సంప్రదించండి.', 'आपका आवेदन मंज़ूर नहीं हुआ। गलती लगे तो पक्का लोकल से संपर्क करें।'],
    'We now need a few more details from every delivery partner. You can finish deliveries you already have, but you will not get new ones until you complete this and Pakka Local approves it.': ['ప్రతి భాగస్వామి నుండి ఇంకొన్ని వివరాలు కావాలి. ఉన్న డెలివరీలు పూర్తి చేయవచ్చు, ఇది పూర్తి చేసి ఆమోదం వచ్చే వరకు కొత్తవి రావు.', 'हर पार्टनर से कुछ और जानकारी चाहिए। मौजूदा डिलीवरी पूरी कर सकते हैं, यह पूरा होने और मंज़ूरी तक नई नहीं मिलेंगी।'],
    '{x} items still needed': ['ఇంకా {x} అవసరం', 'अभी {x} बाकी'], 'Everything is filled in. Review and submit.': ['అన్నీ నింపారు. చూసి పంపండి.', 'सब भर गया है। देखकर जमा करें।'],
    'Still needed here: {x}': ['ఇక్కడ ఇంకా అవసరం: {x}', 'यहां अभी बाकी: {x}'],
    'Personal details': ['వ్యక్తిగత వివరాలు', 'व्यक्तिगत जानकारी'], 'Identity': ['గుర్తింపు', 'पहचान'], 'Vehicle and licence': ['వాహనం, లైసెన్స్', 'गाड़ी और लाइसेंस'], 'Payout': ['చెల్లింపు', 'भुगतान'], 'Review and submit': ['చూసి పంపండి', 'देखें और जमा करें'],
    'Full legal name (as on your ID)': ['పూర్తి పేరు (ID లో ఉన్నట్లు)', 'पूरा नाम (ID के अनुसार)'], 'Date of birth': ['పుట్టిన తేదీ', 'जन्म तिथि'], 'Emergency contact number': ['అత్యవసర ఫోన్ నంబర్', 'आपातकालीन संपर्क नंबर'],
    'Current address with PIN code': ['ప్రస్తుత చిరునామా, పిన్ కోడ్‌తో', 'मौजूदा पता, पिन कोड के साथ'], 'Email (optional)': ['ఇమెయిల్ (ఐచ్ఛికం)', 'ईमेल (वैकल्पिक)'], 'Mobile number': ['మొబైల్ నంబర్', 'मोबाइल नंबर'],
    'Verified': ['ధృవీకరించబడింది', 'सत्यापित'], 'Not verified': ['ధృవీకరించలేదు', 'सत्यापित नहीं'], 'Send code': ['కోడ్ పంపండి', 'कोड भेजें'], 'Verify': ['ధృవీకరించండి', 'सत्यापित करें'], '6-digit code': ['6 అంకెల కోడ్', '6 अंकों का कोड'],
    'A clear, recent photo of your face. Customers see it only after you pick up their order.': ['మీ ముఖం స్పష్టమైన తాజా ఫోటో. ఆర్డర్ తీసుకున్నాకే కస్టమర్లకు కనిపిస్తుంది.', 'आपके चेहरे की साफ़, हाल की फ़ोटो। ऑर्डर पिकअप के बाद ही ग्राहक देखेंगे।'],
    'Identity document': ['గుర్తింపు పత్రం', 'पहचान पत्र'], 'Choose a document': ['పత్రం ఎంచుకోండి', 'दस्तावेज़ चुनें'], 'Last 4 characters of the document number': ['పత్రం నంబర్ చివరి 4 అక్షరాలు', 'दस्तावेज़ नंबर के आखिरी 4 अक्षर'],
    'Vehicle type': ['వాహన రకం', 'गाड़ी का प्रकार'], 'Choose': ['ఎంచుకోండి', 'चुनें'], 'Vehicle company name': ['వాహన కంపెనీ పేరు', 'गाड़ी की कंपनी का नाम'], 'e.g. Hero, Honda, TVS': ['ఉదా. Hero, Honda, TVS', 'जैसे Hero, Honda, TVS'], 'Camera': ['కెమెరా', 'कैमरा'], '{n} deliveries': ['{n} డెలివరీలు', '{n} डिलीवरी'], '1 delivery': ['1 డెలివరీ', '1 डिलीवरी'], 'until delivered': ['డెలివరీ అయ్యే వరకు', 'डिलीवरी होने तक'], 'Order {n}': ['ఆర్డర్ {n}', 'ऑर्डर {n}'], 'Deliver now': ['ఇప్పుడు డెలివరీ చేయండి', 'अभी डिलीवर करें'], 'Ready to collect': ['తీసుకోవడానికి సిద్ధం', 'लेने के लिए तैयार'], 'Cooking': ['వంట జరుగుతోంది', 'बन रहा है'], 'Take a photo with the camera': ['కెమెరాతో ఫోటో తీయండి', 'कैमरे से फ़ोटो लें'], 'Model': ['మోడల్', 'मॉडल'], 'Registration number': ['రిజిస్ట్రేషన్ నంబర్', 'रजिस्ट्रेशन नंबर'],
    'Driving licence number': ['డ్రైవింగ్ లైసెన్స్ నంబర్', 'ड्राइविंग लाइसेंस नंबर'], 'Licence valid until': ['లైసెన్స్ చెల్లుబాటు తేదీ', 'लाइसेंस वैध तक'], 'Insurance policy number (optional)': ['ఇన్సూరెన్స్ పాలసీ నంబర్ (ఐచ్ఛికం)', 'बीमा पॉलिसी नंबर (वैकल्पिक)'],
    'No driving licence or registration is needed for a bicycle.': ['సైకిల్‌కి లైసెన్స్, రిజిస్ట్రేషన్ అవసరం లేదు.', 'साइकिल के लिए लाइसेंस या रजिस्ट्रेशन ज़रूरी नहीं।'],
    'Payout details': ['చెల్లింపు వివరాలు', 'भुगतान की जानकारी'], 'Where Pakka Local sends your earnings. Stored encrypted; only the last digits are shown here.': ['మీ సంపాదన ఎక్కడికి పంపాలి. సురక్షితంగా దాచబడుతుంది; చివరి అంకెలు మాత్రమే కనిపిస్తాయి.', 'आपकी कमाई कहां भेजें। सुरक्षित रखा जाता है; सिर्फ़ आखिरी अंक दिखते हैं।'],
    'UPI ID': ['UPI ID', 'UPI ID'], 'Bank account': ['బ్యాంక్ ఖాతా', 'बैंक खाता'], 'Saved:': ['సేవ్ అయింది:', 'सेव है:'], 'Change UPI ID': ['UPI ID మార్చండి', 'UPI ID बदलें'], 'Account holder name': ['ఖాతాదారు పేరు', 'खाताधारक का नाम'],
    'Saved account ending': ['సేవ్ అయిన ఖాతా చివర', 'सेव खाता, आखिरी अंक'], 'Change account number': ['ఖాతా నంబర్ మార్చండి', 'खाता नंबर बदलें'], 'Account number': ['ఖాతా నంబర్', 'खाता नंबर'], 'IFSC code': ['IFSC కోడ్', 'IFSC कोड'],
    'Complete these before submitting:': ['పంపే ముందు ఇవి పూర్తి చేయండి:', 'जमा करने से पहले ये पूरा करें:'], 'All required details and documents are in.': ['అవసరమైన వివరాలు, పత్రాలు అన్నీ ఉన్నాయి.', 'सारी ज़रूरी जानकारी और दस्तावेज़ हैं।'],
    'Submit for verification': ['ధృవీకరణకు పంపండి', 'सत्यापन के लिए जमा करें'], 'Submit again': ['మళ్ళీ పంపండి', 'फिर से जमा करें'], 'Next ›': ['తర్వాత ›', 'आगे ›'], 'Saving…': ['సేవ్ అవుతోంది…', 'सेव हो रहा है…'], 'Saved just now': ['ఇప్పుడే సేవ్ అయింది', 'अभी सेव हुआ'],
    'Uploaded': ['అప్‌లోడ్ అయింది', 'अपलोड हुआ'], 'Not uploaded yet': ['ఇంకా అప్‌లోడ్ చేయలేదు', 'अभी अपलोड नहीं'], 'Upload': ['అప్‌లోడ్', 'अपलोड'], 'Replace': ['మార్చండి', 'बदलें'], 'View': ['చూడండి', 'देखें'], '(optional)': ['(ఐచ్ఛికం)', '(वैकल्पिक)'],
    'Needs correction': ['సవరణ అవసరం', 'सुधार ज़रूरी'], 'needs correction': ['సవరణ అవసరం', 'सुधार ज़रूरी'], 'History': ['చరిత్ర', 'इतिहास'], 'Sign out': ['సైన్ అవుట్', 'साइन आउट'],
    'My details': ['నా వివరాలు', 'मेरी जानकारी'], 'Photo on file': ['ఫోటో ఉంది', 'फ़ोटो है'], 'Name': ['పేరు', 'नाम'], 'Mobile': ['మొబైల్', 'मोबाइल'], 'Email': ['ఇమెయిల్', 'ईमेल'], 'Address': ['చిరునామా', 'पता'],
    'Emergency contact': ['అత్యవసర సంప్రదింపు', 'आपातकालीन संपर्क'], 'VEHICLE AND DOCUMENTS': ['వాహనం, పత్రాలు', 'गाड़ी और दस्तावेज़'], 'Vehicle': ['వాహనం', 'गाड़ी'], 'Number plate': ['నంబర్ ప్లేట్', 'नंबर प्लेट'], 'Licence': ['లైసెన్స్', 'लाइसेंस'],
    'Licence valid till': ['లైసెన్స్ చెల్లుబాటు', 'लाइसेंस वैध तक'], 'ID': ['ID', 'ID'], 'PAYOUTS': ['చెల్లింపులు', 'भुगतान'], 'Paid to': ['చెల్లించే చోటు', 'भुगतान यहां'], 'Account holder': ['ఖాతాదారు', 'खाताधारक'],
    'To change any of these, contact Pakka Local support.': ['వీటిలో ఏదైనా మార్చాలంటే పక్కా లోకల్ సపోర్ట్‌ను సంప్రదించండి.', 'इनमें कुछ बदलना हो तो पक्का लोकल सपोर्ट से संपर्क करें।'],
    'Alerts in the Pakka Rider app': ['పక్కా రైడర్ యాప్‌లో అలర్ట్‌లు', 'पक्का राइडर ऐप में अलर्ट'],
    'While you are online, new offers ring and show a notification even when you use other apps or the screen is off. The round Pakka Rider icon on the side of the screen brings you back.': ['మీరు ఆన్‌లైన్‌లో ఉన్నప్పుడు, వేరే యాప్ వాడుతున్నా లేదా స్క్రీన్ ఆఫ్‌లో ఉన్నా కొత్త ఆర్డర్లు రింగ్ అవుతాయి. పక్కన ఉండే గుండ్రని ఐకాన్ మిమ్మల్ని తిరిగి తీసుకొస్తుంది.', 'ऑनलाइन रहते हुए, दूसरे ऐप या स्क्रीन बंद होने पर भी नए ऑर्डर बजेंगे। साइड का गोल आइकन आपको वापस लाता है।'],
    'Profile photo': ['ప్రొఫైల్ ఫోటో', 'प्रोफ़ाइल फ़ोटो'], 'Identity document (front)': ['గుర్తింపు పత్రం (ముందు)', 'पहचान पत्र (आगे)'], 'Identity document (back)': ['గుర్తింపు పత్రం (వెనుక)', 'पहचान पत्र (पीछे)'], 'Driving licence': ['డ్రైవింగ్ లైసెన్స్', 'ड्राइविंग लाइसेंस'],
    'Vehicle registration certificate (RC)': ['వాహన రిజిస్ట్రేషన్ (RC)', 'गाड़ी रजिस्ट्रेशन (RC)'], 'Vehicle photo (number plate visible)': ['వాహనం ఫోటో (నంబర్ ప్లేట్ కనిపించేలా)', 'गाड़ी की फ़ोटो (नंबर प्लेट दिखे)'], 'Vehicle insurance': ['వాహన ఇన్సూరెన్స్', 'गाड़ी बीमा'],
    'Motorcycle': ['మోటార్‌సైకిల్', 'मोटरसाइकिल'], 'Scooter': ['స్కూటర్', 'स्कूटर'], 'Electric Scooter': ['ఎలక్ట్రిక్ స్కూటర్', 'इलेक्ट्रिक स्कूटर'], 'Bicycle': ['సైకిల్', 'साइकिल'],
    'Submit your application for verification? You cannot edit it while it is being reviewed.': ['ధృవీకరణకు దరఖాస్తు పంపాలా? తనిఖీ జరుగుతున్నప్పుడు మార్చలేరు.', 'सत्यापन के लिए आवेदन जमा करें? जांच के दौरान बदल नहीं सकते।'], 'Submit': ['పంపండి', 'जमा करें'],
    'Submitted for verification': ['ధృవీకరణకు పంపారు', 'सत्यापन के लिए जमा हुआ'], 'Code sent to your mobile number': ['మీ మొబైల్‌కి కోడ్ పంపాం', 'आपके मोबाइल पर कोड भेजा'], 'Mobile number verified': ['మొబైల్ నంబర్ ధృవీకరించబడింది', 'मोबाइल नंबर सत्यापित'],
    // ---- sign in
    'Delivery partner': ['డెలివరీ భాగస్వామి', 'डिलीवरी पार्टनर'], 'Ride with Pakka Local': ['పక్కా లోకల్‌తో రైడ్ చేయండి', 'पक्का लोकल के साथ राइड करें'], 'Deliver hot food from local kitchens near you.': ['మీ దగ్గరి వంటశాలల నుండి వేడి ఆహారం అందించండి.', 'अपने पास की रसोई से गरम खाना पहुंचाएं।'],
    'At least ₹20 for every delivery': ['ప్రతి డెలివరీకి కనీసం ₹20', 'हर डिलीवरी पर कम से कम ₹20'], 'See your payout before you accept': ['అంగీకరించే ముందే మీ చెల్లింపు చూడండి', 'स्वीकार करने से पहले अपना भुगतान देखें'], 'Quick sign-up with your mobile number': ['మొబైల్ నంబర్‌తో త్వరగా చేరండి', 'मोबाइल नंबर से जल्दी जुड़ें'],
    'Sign in or join': ['సైన్ ఇన్ లేదా చేరండి', 'साइन इन या जुड़ें'], 'Enter your mobile number. We’ll send a 6-digit code by SMS.': ['మీ మొబైల్ నంబర్ నమోదు చేయండి. SMS ద్వారా 6 అంకెల కోడ్ పంపుతాం.', 'अपना मोबाइल नंबर डालें। हम SMS से 6 अंकों का कोड भेजेंगे।'],
    'Send OTP': ['OTP పంపండి', 'OTP भेजें'], 'New delivery partner? Sign in with your number, then add your details and documents. Pakka Local checks them before you can take deliveries.': ['కొత్త భాగస్వామా? మీ నంబర్‌తో సైన్ ఇన్ చేసి వివరాలు, పత్రాలు జోడించండి. డెలివరీలకు ముందు పక్కా లోకల్ తనిఖీ చేస్తుంది.', 'नए पार्टनर? अपने नंबर से साइन इन करें, फिर जानकारी और दस्तावेज़ जोड़ें। डिलीवरी से पहले पक्का लोकल जांच करेगा।'],
    'Sign in with password instead': ['పాస్‌వర్డ్‌తో సైన్ ఇన్', 'पासवर्ड से साइन इन करें'], 'Enter the 6-digit code': ['6 అంకెల కోడ్ నమోదు చేయండి', '6 अंकों का कोड डालें'], 'Sent by SMS to': ['SMS ద్వారా పంపాం:', 'SMS से भेजा:'],
    'Verify and continue': ['ధృవీకరించి కొనసాగండి', 'सत्यापित करें और आगे बढ़ें'], 'Change number': ['నంబర్ మార్చండి', 'नंबर बदलें'], 'Resend in {x}s': ['{x} సె. లో మళ్ళీ పంపండి', '{x} सेकंड में फिर भेजें'], 'Resend code': ['కోడ్ మళ్ళీ పంపండి', 'कोड फिर भेजें'],
    'Enter your 10-digit mobile number.': ['మీ 10 అంకెల మొబైల్ నంబర్ నమోదు చేయండి.', 'अपना 10 अंकों का मोबाइल नंबर डालें।'], 'Enter the 6-digit code.': ['6 అంకెల కోడ్ నమోదు చేయండి.', '6 अंकों का कोड डालें।'], 'New code sent': ['కొత్త కోడ్ పంపాం', 'नया कोड भेजा'],
    'Welcome! Let’s set up your delivery partner profile.': ['స్వాగతం! మీ డెలివరీ భాగస్వామి ప్రొఫైల్ సిద్ధం చేద్దాం.', 'स्वागत है! आपकी डिलीवरी पार्टनर प्रोफ़ाइल बनाते हैं।'], 'Welcome back!': ['తిరిగి స్వాగతం!', 'फिर से स्वागत है!'],
    // ---- messages from the server (shown as pop-ups)
    'You are the only delivery partner online, so this order cannot be turned down. Please accept it.': ['ఆన్‌లైన్‌లో మీరు ఒక్కరే భాగస్వామి, కాబట్టి ఈ ఆర్డర్‌ను వద్దనలేరు. దయచేసి అంగీకరించండి.', 'अभी ऑनलाइन आप अकेले पार्टनर हैं, इसलिए यह ऑर्डर मना नहीं कर सकते। कृपया स्वीकार करें।'],
    'This order is no longer available.': ['ఈ ఆర్డర్ ఇక అందుబాటులో లేదు.', 'यह ऑर्डर अब उपलब्ध नहीं है।'], 'Finish your current deliveries first.': ['ముందు ప్రస్తుత డెలివరీలు పూర్తి చేయండి.', 'पहले मौजूदा डिलीवरी पूरी करें।'],
    'You must be online and approved to accept deliveries.': ['డెలివరీలు తీసుకోవడానికి ఆన్‌లైన్‌లో, ఆమోదంతో ఉండాలి.', 'डिलीवरी लेने के लिए ऑनलाइन और मंज़ूर होना ज़रूरी है।'],
    'Choose a reason.': ['ఒక కారణం ఎంచుకోండి.', 'एक कारण चुनें।'], 'Tell us the reason (a few words).': ['కారణం చెప్పండి (కొన్ని మాటల్లో).', 'कारण बताएं (कुछ शब्दों में)।'],
    'Wrong code. Please check and try again.': ['కోడ్ తప్పు. చూసి మళ్ళీ ప్రయత్నించండి.', 'कोड गलत है। जांचकर फिर कोशिश करें।'],
    'The server is busy for a moment. Please try again.': ['సర్వర్ కాసేపు బిజీగా ఉంది. మళ్ళీ ప్రయత్నించండి.', 'सर्वर कुछ देर व्यस्त है। फिर कोशिश करें।'],
    // ---- staying online during a delivery
    'Online until delivered': ['డెలివరీ అయ్యే వరకు ఆన్‌లైన్', 'डिलीवरी तक ऑनलाइन'],
    'You have an order to deliver. You can go offline after you deliver it.': ['మీరు డెలివరీ చేయాల్సిన ఆర్డర్ ఉంది. అది డెలివరీ చేసిన తర్వాతే ఆఫ్‌లైన్ కావచ్చు.', 'आपके पास डिलीवर करने के लिए ऑर्डर है। उसे डिलीवर करने के बाद ही आप ऑफ़लाइन हो सकते हैं।'],
    // ---- app update
    'Update required': ['అప్‌డేట్ తప్పనిసరి', 'अपडेट ज़रूरी है'], 'Update available': ['అప్‌డేట్ అందుబాటులో ఉంది', 'अपडेट उपलब्ध है'],
    'Pakka Rider {x} is ready (you have {y}).': ['Pakka Rider {x} సిద్ధంగా ఉంది (మీ దగ్గర {y} ఉంది).', 'Pakka Rider {x} तैयार है (आपके पास {y} है)।'],
    'an older version': ['పాత వెర్షన్', 'पुराना वर्शन'], 'Please update to continue.': ['కొనసాగడానికి దయచేసి అప్‌డేట్ చేయండి.', 'जारी रखने के लिए कृपया अपडेट करें।'],
    'Download update': ['అప్‌డేట్ డౌన్‌లోడ్ చేయండి', 'अपडेट डाउनलोड करें'], 'Later': ['తర్వాత', 'बाद में'], 'Download again': ['మళ్ళీ డౌన్‌లోడ్ చేయండి', 'फिर से डाउनलोड करें'], 'Downloading…': ['డౌన్‌లోడ్ అవుతోంది…', 'डाउनलोड हो रहा है…'],
    'Android will ask you to confirm Update. You stay signed in.': ['Android "Update" నిర్ధారించమని అడుగుతుంది. మీరు సైన్ ఇన్‌లోనే ఉంటారు.', 'Android "Update" की पुष्टि करने को कहेगा। आप साइन इन ही रहेंगे।'],
    'Your browser is downloading the update. When it finishes, tap Open, then Update. If Android asks, allow installs from your browser.': ['మీ బ్రౌజర్ అప్‌డేట్‌ను డౌన్‌లోడ్ చేస్తోంది. పూర్తయ్యాక Open, తర్వాత Update నొక్కండి. Android అడిగితే, బ్రౌజర్ నుండి ఇన్‌స్టాల్‌కు అనుమతించండి.', 'आपका ब्राउज़र अपडेट डाउनलोड कर रहा है। पूरा होने पर Open, फिर Update दबाएँ। Android पूछे तो ब्राउज़र से इंस्टॉल की अनुमति दें।'],
    'The last download is still finishing. Wait 2 minutes, or tap “Download with browser”.': ['ముందు డౌన్‌లోడ్ ఇంకా పూర్తవుతోంది. 2 నిమిషాలు ఆగండి, లేదా “బ్రౌజర్‌తో డౌన్‌లోడ్” నొక్కండి.', 'पिछला डाउनलोड अभी पूरा हो रहा है। 2 मिनट रुकें, या “ब्राउज़र से डाउनलोड” दबाएँ।'],
    'Did Android say “App not installed”?': ['Android “App not installed” అని చూపిందా?', 'क्या Android ने “App not installed” दिखाया?'],
    'Close that message and tap Download again.': ['ఆ సందేశాన్ని మూసి, మళ్లీ డౌన్‌లోడ్ నొక్కండి.', 'वह संदेश बंद करें और फिर से डाउनलोड दबाएँ।'],
    'Still not? Free some space on the phone (about 100 MB) and try again.': ['ఇంకా కాలేదా? ఫోన్‌లో కొంత ఖాళీ (సుమారు 100 MB) చేసి మళ్లీ ప్రయత్నించండి.', 'फिर भी नहीं? फ़ोन में थोड़ी जगह (लगभग 100 MB) खाली करें और फिर कोशिश करें।'],
    'Still not? Download it with your browser, then open the file and tap Update.': ['ఇంకా కాలేదా? బ్రౌజర్‌తో డౌన్‌లోడ్ చేసి, ఫైల్ తెరిచి “Update” నొక్కండి.', 'फिर भी नहीं? ब्राउज़र से डाउनलोड करें, फिर फ़ाइल खोलकर “Update” दबाएँ।'],
    'Download with browser': ['బ్రౌజర్‌తో డౌన్‌లోడ్', 'ब्राउज़र से डाउनलोड'],
    'Tap “Update” on the Android screen': ['Android స్క్రీన్‌పై “Update” నొక్కండి', 'Android स्क्रीन पर “Update” दबाएँ'],
    'Turn on “Allow from this source” for Pakka Rider, come back, then tap Download update again.': ['Pakka Rider కోసం “Allow from this source” ఆన్ చేసి, తిరిగి వచ్చి, మళ్ళీ అప్‌డేట్ డౌన్‌లోడ్ నొక్కండి.', 'Pakka Rider के लिए “Allow from this source” चालू करें, वापस आएँ, फिर से अपडेट डाउनलोड दबाएँ।'],
    'Download failed. Check your internet and try again.': ['డౌన్‌లోడ్ విఫలమైంది. ఇంటర్నెట్ చూసి మళ్ళీ ప్రయత్నించండి.', 'डाउनलोड नहीं हुआ। इंटरनेट जाँचें और फिर कोशिश करें।'],
    'Update Pakka Rider': ['Pakka Rider అప్‌డేట్ చేయండి', 'Pakka Rider अपडेट करें'],
    'Install the latest Pakka Rider app (1.3 or newer) for the background check and more reliable background alerts.': ['బ్యాక్‌గ్రౌండ్ చెక్ మరియు నమ్మకమైన అలర్ట్‌ల కోసం తాజా Pakka Rider యాప్ (1.3 లేదా కొత్తది) ఇన్‌స్టాల్ చేయండి.', 'बैकग्राउंड जाँच और भरोसेमंद अलर्ट के लिए नया Pakka Rider ऐप (1.3 या नया) इंस्टॉल करें।'],
    // ---- background check
    'Background check': ['బ్యాక్‌గ్రౌండ్ చెక్', 'बैकग्राउंड जाँच'], 'Background alerts ready': ['బ్యాక్‌గ్రౌండ్ అలర్ట్‌లు సిద్ధం', 'बैकग्राउंड अलर्ट तैयार'],
    'Fix these so offers keep ringing when you use other apps or lock the phone.': ['ఇతర యాప్‌లు వాడుతున్నా, ఫోన్ లాక్ చేసినా ఆర్డర్లు మోగేలా వీటిని సరిచేయండి.', 'इन्हें ठीक करें ताकि दूसरे ऐप चलाते या फ़ोन लॉक होने पर भी ऑर्डर बजें।'],
    'Offers ring and your location updates even when you switch apps or lock the phone.': ['యాప్ మార్చినా, ఫోన్ లాక్ చేసినా ఆర్డర్లు మోగుతాయి, మీ లొకేషన్ అప్‌డేట్ అవుతుంది.', 'ऐप बदलने या फ़ोन लॉक करने पर भी ऑर्डर बजते हैं और आपकी लोकेशन अपडेट होती है।'],
    'Go online to start receiving offers in the background.': ['బ్యాక్‌గ్రౌండ్‌లో ఆర్డర్లు పొందడానికి ఆన్‌లైన్‌కి వెళ్ళండి.', 'बैकग्राउंड में ऑर्डर पाने के लिए ऑनलाइन जाएँ।'],
    '{x} phones can also stop apps on their own: open App info → Battery and turn on Allow background activity / Auto-launch for Pakka Rider.': ['{x} ఫోన్లు యాప్‌లను తమంతట తామే ఆపవచ్చు: App info → Battery తెరిచి Pakka Rider కోసం Allow background activity / Auto-launch ఆన్ చేయండి.', '{x} फ़ोन अपने आप ऐप बंद कर सकते हैं: App info → Battery खोलें और Pakka Rider के लिए Allow background activity / Auto-launch चालू करें।'],
    '{x} phone tips': ['{x} ఫోన్ చిట్కాలు', '{x} फ़ोन टिप्स'], 'Open App info': ['App info తెరవండి', 'App info खोलें'], 'Restart': ['రీస్టార్ట్', 'रीस्टार्ट'], 'Fix': ['సరిచేయండి', 'ठीक करें'],
    'Location': ['లొకేషన్', 'लोकेशन'], 'Notifications': ['నోటిఫికేషన్లు', 'नोटिफ़िकेशन'], 'Background running': ['బ్యాక్‌గ్రౌండ్‌లో నడవడం', 'बैकग्राउंड में चलना'],
    'Ring on lock screen': ['లాక్ స్క్రీన్‌పై మోగడం', 'लॉक स्क्रीन पर बजना'], 'Floating icon': ['ఫ్లోటింగ్ ఐకాన్', 'फ़्लोटिंग आइकन'], 'Running in background': ['బ్యాక్‌గ్రౌండ్‌లో నడుస్తోంది', 'बैकग्राउंड में चल रहा है'],
    'Allow location for Pakka Rider': ['Pakka Rider కి లొకేషన్ అనుమతించండి', 'Pakka Rider को लोकेशन की अनुमति दें'], 'Turn on your phone’s Location': ['మీ ఫోన్ లొకేషన్ ఆన్ చేయండి', 'अपने फ़ोन की लोकेशन चालू करें'],
    'Needed to ring for new offers': ['కొత్త ఆర్డర్లకు మోగడానికి అవసరం', 'नए ऑर्डर पर बजने के लिए ज़रूरी'], 'Allow Pakka Rider to run without battery restrictions': ['బ్యాటరీ పరిమితులు లేకుండా Pakka Rider నడవడానికి అనుమతించండి', 'Pakka Rider को बिना बैटरी पाबंदी के चलने दें'],
    'Allow “Full screen notifications” so offers ring and show over the lock screen like a call': ['ఆర్డర్లు కాల్ లాగా లాక్ స్క్రీన్‌పై మోగేలా “Full screen notifications” అనుమతించండి', 'ऑर्डर कॉल की तरह लॉक स्क्रीन पर बजें, इसके लिए “Full screen notifications” की अनुमति दें'],
    'If Android says “App was denied access”: App info → ⋮ → Allow restricted settings, then allow again': ['Android “App was denied access” అంటే: App info → ⋮ → Allow restricted settings, తర్వాత మళ్ళీ అనుమతించండి', 'अगर Android “App was denied access” कहे: App info → ⋮ → Allow restricted settings, फिर दोबारा अनुमति दें'],
    'Allow “Display over other apps”': ['“Display over other apps” అనుమతించండి', '“Display over other apps” की अनुमति दें'], 'Not running. Tap Restart.': ['నడవడం లేదు. రీస్టార్ట్ నొక్కండి.', 'नहीं चल रहा। रीस्टार्ट दबाएँ।'],
    // ---- cashouts
    'Request': ['అభ్యర్థన', 'अनुरोध'], 'Reason:': ['కారణం:', 'कारण:'], 'Reference:': ['రిఫరెన్స్:', 'रेफ़रेंस:'],
    'Available: {x}. You can have one open request at a time.': ['అందుబాటులో: {x}. ఒకేసారి ఒక్క అభ్యర్థన మాత్రమే ఉండవచ్చు.', 'उपलब्ध: {x}। एक समय में एक ही अनुरोध खुला रह सकता है।'],
    // ---- live location and phone notifications cards
    'Getting your location…': ['మీ లొకేషన్ తీసుకుంటోంది…', 'आपकी लोकेशन ली जा रही है…'], 'Sharing live location': ['లైవ్ లొకేషన్ షేర్ అవుతోంది', 'लाइव लोकेशन शेयर हो रही है'],
    'Only during this delivery. It keeps updating while you use Maps or lock the phone, as long as you stay online in Pakka Rider.': ['ఈ డెలివరీ సమయంలో మాత్రమే. మీరు Pakka Rider లో ఆన్‌లైన్‌లో ఉన్నంతవరకు, Maps వాడుతున్నా లేదా ఫోన్ లాక్ చేసినా అప్‌డేట్ అవుతూనే ఉంటుంది.', 'सिर्फ़ इस डिलीवरी के दौरान। जब तक आप Pakka Rider में ऑनलाइन हैं, Maps चलाने या फ़ोन लॉक करने पर भी अपडेट होती रहती है।'],
    'Only during this delivery, and only while this screen is open and switched on. If you lock the phone, switch apps or close Chrome, sharing pauses and the customer sees your last position marked as old.': ['ఈ డెలివరీ సమయంలో, ఈ స్క్రీన్ తెరిచి ఆన్‌లో ఉన్నప్పుడు మాత్రమే. ఫోన్ లాక్ చేసినా, యాప్ మార్చినా, Chrome మూసినా షేరింగ్ ఆగిపోతుంది; కస్టమర్‌కి మీ చివరి స్థానం పాతదిగా కనిపిస్తుంది.', 'सिर्फ़ इस डिलीवरी के दौरान और जब तक यह स्क्रीन खुली और चालू है। फ़ोन लॉक करने, ऐप बदलने या Chrome बंद करने पर शेयरिंग रुक जाती है और ग्राहक को आपकी आख़िरी जगह पुरानी दिखती है।'],
    'No GPS signal yet. Move to open sky and keep this screen on.': ['ఇంకా GPS సిగ్నల్ లేదు. ఖాళీ ప్రదేశానికి వెళ్ళి ఈ స్క్రీన్ ఆన్‌లో ఉంచండి.', 'अभी GPS सिग्नल नहीं है। खुले आसमान के नीचे जाएँ और यह स्क्रीन चालू रखें।'],
    'Can’t reach the server. Your location will resume when the connection is back.': ['సర్వర్ అందడం లేదు. కనెక్షన్ వచ్చాక మీ లొకేషన్ మళ్ళీ మొదలవుతుంది.', 'सर्वर से जुड़ नहीं पा रहे। कनेक्शन लौटने पर आपकी लोकेशन फिर शुरू होगी।'],
    'Location is blocked, so the customer can’t see where you are. Allow location for this site in Chrome settings, then tap': ['లొకేషన్ బ్లాక్ అయింది, కాబట్టి మీరు ఎక్కడ ఉన్నారో కస్టమర్‌కి కనిపించదు. Chrome సెట్టింగ్స్‌లో ఈ సైట్‌కి లొకేషన్ అనుమతించి, తర్వాత నొక్కండి', 'लोकेशन ब्लॉक है, इसलिए ग्राहक नहीं देख सकता कि आप कहाँ हैं। Chrome सेटिंग में इस साइट को लोकेशन की अनुमति दें, फिर दबाएँ'],
    'Try again': ['మళ్ళీ ప్రయత్నించండి', 'फिर कोशिश करें'], 'This browser cannot share location.': ['ఈ బ్రౌజర్ లొకేషన్ షేర్ చేయలేదు.', 'यह ब्राउज़र लोकेशन शेयर नहीं कर सकता।'],
    'Delivery offers when the app is closed': ['యాప్ మూసి ఉన్నప్పుడూ డెలివరీ ఆర్డర్లు', 'ऐप बंद होने पर भी डिलीवरी ऑर्डर'],
    'Get a notification when a delivery is available, even if this app is closed.': ['యాప్ మూసి ఉన్నా, డెలివరీ అందుబాటులో ఉంటే నోటిఫికేషన్ పొందండి.', 'ऐप बंद होने पर भी डिलीवरी उपलब्ध होते ही नोटिफ़िकेशन पाएँ।'],
    'Notifications are on': ['నోటిఫికేషన్లు ఆన్‌లో ఉన్నాయి', 'नोटिफ़िकेशन चालू हैं'], 'This device will be alerted.': ['ఈ ఫోన్‌కి అలర్ట్ వస్తుంది.', 'इस फ़ोन पर अलर्ट आएगा।'],
    'Test': ['టెస్ట్', 'टेस्ट'], 'Turn off': ['ఆఫ్ చేయండి', 'बंद करें'],
    'This browser can’t show background notifications. Keep the app open to get alerts.': ['ఈ బ్రౌజర్ బ్యాక్‌గ్రౌండ్ నోటిఫికేషన్లు చూపించలేదు. అలర్ట్‌ల కోసం యాప్ తెరిచి ఉంచండి.', 'यह ब्राउज़र बैकग्राउंड नोटिफ़िकेशन नहीं दिखा सकता। अलर्ट के लिए ऐप खुला रखें।'],
    'Notifications are blocked': ['నోటిఫికేషన్లు బ్లాక్ అయ్యాయి', 'नोटिफ़िकेशन ब्लॉक हैं'],
    'Allow notifications for this site in your browser or phone settings, then come back.': ['బ్రౌజర్ లేదా ఫోన్ సెట్టింగ్స్‌లో ఈ సైట్‌కి నోటిఫికేషన్లు అనుమతించి, తిరిగి రండి.', 'ब्राउज़र या फ़ोन सेटिंग में इस साइट के नोटिफ़िकेशन की अनुमति दें, फिर वापस आएँ।'],
    'Enable notifications': ['నోటిఫికేషన్లు ఆన్ చేయండి', 'नोटिफ़िकेशन चालू करें'],
  };
  const IDX = { te: 0, hi: 1 };
  PL.lang = () => lang;
  PL.tr = (s, vars) => { if (s == null) return s; const str = String(s), row = lang !== 'en' ? D[str] : null;
    let out = row ? row[IDX[lang]] || str : str;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v));
    return out; };
  PL.langs = LANGS;
  PL.setLang = (k) => { try { localStorage.setItem(KEY, k); localStorage.setItem(KEY + '.asked', '1'); } catch { /* private mode */ } location.reload(); };
  document.documentElement.lang = lang;
  // status names the shared code shows (chips), and every pop-up message, in the partner's language
  for (const [k, v] of Object.entries(PL.LABEL || {})) PL.LABEL[k] = PL.tr(v);
  Object.assign(PL.LABEL, { PAID: PL.tr('Paid'), PENDING: PL.tr('Pending'), APPROVED: PL.tr('Approved'), REJECTED: PL.tr('Rejected') });
  const toast = PL.toast; PL.toast = (m, k) => toast(PL.tr(m), k);
  // the picker: a sheet with the three languages; asked once on the first visit
  PL.langPick = (first) => PL.modal(`<div class="lg-pick"><h3>${first ? 'Choose your language · మీ భాష · अपनी भाषा' : PL.tr('Choose your language')}</h3>
      ${LANGS.map(([k, name, s]) => `<button class="lg-opt ${k === lang ? 'on' : ''}" data-act="set-lang" data-l="${k}"><span class="lg-s">${s}</span><b>${name}</b>${k === lang ? PL.icon('check') : ''}</button>`).join('')}
      <p class="small mute mt2">${PL.tr('You can change it any time from the top of the screen.')}</p></div>`, { onClose: () => { try { localStorage.setItem(KEY + '.asked', '1'); } catch { /* private */ } } });
  PL.actions['set-lang'] = (el) => (el.dataset.l === lang ? PL.closeModal() : PL.setLang(el.dataset.l));
  PL.actions['lang-pick'] = () => PL.langPick(false);
  PL.langAsk = () => { let asked = '1'; try { asked = localStorage.getItem(KEY + '.asked'); } catch { /* private */ } if (!asked) setTimeout(() => PL.langPick(true), 400); };
  PL.langBtn = () => `<button class="lg-btn" data-act="lang-pick" aria-label="${PL.tr('Language')}">${PL.icon('globe', 'width="16" height="16"')}<span>${LANGS.find(([k]) => k === lang)[2]}</span></button>`;
})();
