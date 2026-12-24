const menu = [
	{
		name: 'Party Jollof Rice & Chicken', price: 4500, category: 'rice',
		detail: 'Smoky party jollof · fried chicken · boiled egg',
		image: '/assets/food/jollof-rice.jpg',
		imageAlt: 'Plate of smoky jollof rice with fried chicken and a boiled egg', tag: 'Bestseller',
		imageCredit: { author: 'daSupremo', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Jollof_rice_with_boiled_egg_and_fried_chicken.jpg' }
	},
	{
		name: 'Nigerian Fried Rice', price: 4500, category: 'rice',
		detail: 'Liver · mixed vegetables · curry and thyme',
		image: '/assets/food/fried-rice.jpg',
		imageAlt: 'Nigerian fried rice with carrots, green beans and sweet corn', tag: 'Party favorite',
		imageCredit: { author: 'Halima Waziri', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:A_food_flask_of_Fried_rice.jpg' }
	},
	{
		name: 'Ofada Rice & Ayamase', price: 5500, category: 'rice',
		detail: 'Local ofada rice · green pepper ayamase · assorted meat · eggs',
		image: '/assets/food/ofada-ayamase.jpg',
		imageAlt: 'Ofada rice with ayamase stew, boiled eggs and fried plantain on a leaf', tag: 'House special',
		imageCredit: { author: 'Bukky658', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Cooked_Ofada_rice_garnished_with_fried_plantain.jpg' }
	},
	{
		name: 'White Rice, Stew & Dodo', price: 3500, category: 'rice',
		detail: 'Fluffy white rice · tomato beef stew · fried plantain',
		image: '/assets/food/rice-and-stew.jpg',
		imageAlt: 'White rice with red tomato stew, beef and fried plantain', tag: 'Everyday classic',
		imageCredit: { author: 'Solasly', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:A_plate_of_food_for_good_health.jpg' }
	},
	{
		name: 'Pounded Yam & Egusi', price: 6000, category: 'swallow',
		detail: 'Smooth pounded yam · egusi soup · assorted meat · stockfish',
		image: '/assets/food/pounded-yam-egusi.jpg',
		imageAlt: 'Pounded yam served with egusi soup and assorted meats', tag: 'Sunday special',
		imageCredit: { author: 'Onyenachi64', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Egusi_soup_with_pounded_yam_and_assorted_meats.jpg' }
	},
	{
		name: 'Amala & Abula', price: 4500, category: 'swallow',
		detail: 'Yam flour amala · ewedu · gbegiri · beef stew',
		image: '/assets/food/amala-abula.jpg',
		imageAlt: 'Amala with ewedu, gbegiri and beef in pepper stew', tag: 'Ibadan style',
		imageCredit: { author: 'Owoeye007', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Amala_and_Abula.jpg' }
	},
	{
		name: 'Eba & Efo Riro', price: 4500, category: 'swallow',
		detail: 'Garri eba · rich spinach soup · cow skin (ponmo) · goat meat',
		image: '/assets/food/eba-efo-riro.jpg',
		imageAlt: 'Yellow eba with efo riro vegetable soup and assorted meat', tag: 'Rich & leafy',
		imageCredit: { author: 'Umar A Muhammad', license: 'CC0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/deed.en', source: 'https://commons.wikimedia.org/wiki/File:Eba_and_efo_riro.jpg' }
	},
	{
		name: 'Semo & Okra Soup', price: 4000, category: 'swallow',
		detail: 'Semovita · draw okra soup · beef · smoked fish',
		image: '/assets/food/semo-okra.jpg',
		imageAlt: 'Semovita served with okra soup and beef', tag: 'Light & fresh',
		imageCredit: { author: 'Omolarabasirat', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Semovita_and_okro_soup.jpg' }
	},
	{
		name: 'Beef Suya', price: 3000, category: 'grills',
		detail: 'Flame-grilled beef skewers · yaji spice · onions · tomatoes',
		image: '/assets/food/beef-suya.jpg',
		imageAlt: 'Skewers of spicy grilled beef suya with onions and tomatoes', tag: 'A little heat',
		imageCredit: { author: 'WhisperToMe', license: 'CC0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/deed.en', source: 'https://commons.wikimedia.org/wiki/File:SuyavarietiesTX.JPG' }
	},
	{
		name: 'Peppered Goat Meat (Asun)', price: 5000, category: 'grills',
		detail: 'Smoky grilled goat · scotch bonnet · red onions',
		image: '/assets/food/peppered-goat-asun.jpg',
		imageAlt: 'Bowl of spicy peppered goat meat with red onions', tag: 'Owambe favorite',
		imageCredit: { author: 'Omolarabasirat', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Peppered_goat_meat.jpg' }
	},
	{
		name: 'Goat Meat Pepper Soup', price: 4500, category: 'pepper-soup',
		detail: 'Tender goat · pepper soup spice · uziza · scent leaf',
		image: '/assets/food/goat-pepper-soup.jpg',
		imageAlt: 'Bowl of goat meat pepper soup served with bread rolls', tag: 'Warms you up',
		imageCredit: { author: 'Nancy Nwachukwu', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Goat_meat_pepper_soup_served_with_bread.jpg' }
	},
	{
		name: 'Catfish Pepper Soup', price: 7000, category: 'pepper-soup',
		detail: 'Fresh catfish · hot pepper soup broth · scent leaf',
		image: '/assets/food/catfish-pepper-soup.jpg',
		imageAlt: 'Catfish pepper soup with green leaves in a white bowl', tag: 'Point & kill',
		imageCredit: { author: 'Halima Waziri', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Catfish_pepper_soup_with_vegetables.jpg' }
	},
	{
		name: 'Ewa Agoyin & Plantain', price: 3000, category: 'beans',
		detail: 'Soft mashed beans · dark agoyin pepper sauce · dodo',
		image: '/assets/food/ewa-agoyin.jpg',
		imageAlt: 'Plate of ewa agoyin beans with fried plantain', tag: 'Plant powered',
		imageCredit: { author: 'secretlondon123', license: 'CC BY-SA 2.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0', source: 'https://commons.wikimedia.org/wiki/File:Aganyin_Beans_with_Plantain_and_Meat.jpg' }
	},
	{
		name: 'Akara & Pap', price: 2000, category: 'beans',
		detail: 'Crispy bean fritters · warm ogi (pap) · milk & sugar',
		image: '/assets/food/akara-pap.jpg',
		imageAlt: 'Golden akara bean fritters with a bowl of pap', tag: 'Breakfast pick',
		imageCredit: { author: 'FOODIEAFRICAN', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Akara_na_Akamu_(Fried_Bean_cakes_and_Pap).jpg' }
	},
	{
		name: 'Moi Moi', price: 1000, category: 'beans',
		detail: 'Steamed bean pudding · egg · fish',
		image: '/assets/food/moi-moi.jpg',
		imageAlt: 'Moi moi bean pudding with fried plantain and salad', tag: 'Add a side',
		imageCredit: { author: 'Nancy Nwachukwu', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Fried_plantain_and_moi_moi.jpg' }
	},
	{
		name: 'Puff-Puff', price: 1000, category: 'small-chops',
		detail: 'Soft, sweet fried dough balls · six pieces',
		image: '/assets/food/puff-puff.jpg',
		imageAlt: 'Pile of golden puff-puff', tag: 'Party small chops',
		imageCredit: { author: 'Halima Waziri', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Milky_Puff-puff.jpg' }
	},
	{
		name: 'Nigerian Meat Pie', price: 1000, category: 'small-chops',
		detail: 'Buttery pastry · minced beef · potato · carrot',
		image: '/assets/food/meat-pie.jpg',
		imageAlt: 'Golden Nigerian meat pies in a tray', tag: 'Baked today',
		imageCredit: { author: 'Xiinab', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:A_meat_pie.jpg' }
	},
	{
		name: 'Chin Chin', price: 1000, category: 'small-chops',
		detail: 'Crunchy fried dough snack · lightly sweet · nutmeg',
		image: '/assets/food/chin-chin.jpg',
		imageAlt: 'Bowl of crunchy chin chin', tag: 'Snack time',
		imageCredit: { author: 'Kaldari', license: 'CC0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/deed.en', source: 'https://commons.wikimedia.org/wiki/File:Bowl_of_chin-chin.jpg' }
	},
	{
		name: 'Dodo (Fried Plantain)', price: 1000, category: 'small-chops',
		detail: 'Sweet ripe plantain · fried golden',
		image: '/assets/food/dodo.jpg',
		imageAlt: 'Takeaway pack of fried plantain cubes', tag: 'Add a side',
		imageCredit: { author: 'Traorejci', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:ALLOCO.jpg' }
	},
	{
		name: 'Zobo', price: 1000, category: 'drinks',
		detail: 'Chilled hibiscus drink · ginger · pineapple',
		image: '/assets/food/zobo.jpg',
		imageAlt: 'Glass of deep red zobo hibiscus drink', tag: 'Cold & fresh',
		imageCredit: { author: 'claralieu', license: 'CC BY 2.0', licenseUrl: 'https://creativecommons.org/licenses/by/2.0', source: 'https://commons.wikimedia.org/wiki/File:A_glass_of_hibiscus_tea_02.jpg' }
	},
	{
		name: 'Chapman', price: 2000, category: 'drinks',
		detail: 'Fizzy fruity mocktail · cucumber · orange',
		image: '/assets/food/chapman.jpg',
		imageAlt: 'Bowl of red Chapman drink with cucumber and orange slices', tag: 'Party in a glass',
		imageCredit: { author: 'Atimukoh', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Fanta_Chapman.jpg' }
	},
	{
		name: 'Isi Ewu', price: 8000, category: 'specials',
		detail: 'Spiced goat head · palm-oil ugba sauce · utazi · onions',
		image: '/assets/food/isi-ewu.jpg',
		imageAlt: 'Isi ewu goat head pieces with utazi leaves and onion rings', tag: 'Chef’s pick',
		imageCredit: { author: 'Aderiqueza', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Isi_ewu.jpg' }
	},
	{
		name: 'Abacha (African Salad)', price: 3500, category: 'specials',
		detail: 'Shredded cassava · ugba · garden egg · fried fish',
		image: '/assets/food/abacha.jpg',
		imageAlt: 'Plate of abacha African salad with garden eggs and onions', tag: 'Eastern delicacy',
		imageCredit: { author: 'Ceslause', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:A_plate_of_homemade_%C3%A0b%C3%A0ch%C3%A0.jpg' }
	}
];

// Prices are in the shop's currency (naira by default; see CURRENCY in .env).
// Optional add-ons offered with every dish in a category. A price of 0 is a free change,
// such as leaving something out. Ids only need to be unique within a dish.
const categoryExtras = {
	rice: [
		{ id: 'extra-chicken', name: 'Extra fried chicken', price: 2000 },
		{ id: 'extra-dodo', name: 'Extra dodo', price: 500 },
		{ id: 'moi-moi', name: 'Add moi moi', price: 1000 },
		{ id: 'coleslaw', name: 'Coleslaw', price: 500 },
		{ id: 'less-pepper', name: 'Less pepper', price: 0 }
	],
	swallow: [
		{ id: 'extra-swallow', name: 'Extra wrap of swallow', price: 500 },
		{ id: 'assorted-meat', name: 'Extra assorted meat', price: 1500 },
		{ id: 'stockfish', name: 'Add stockfish', price: 2000 },
		{ id: 'less-pepper', name: 'Less pepper', price: 0 }
	],
	grills: [
		{ id: 'double', name: 'Double portion', price: 3000 },
		{ id: 'extra-yaji', name: 'Extra yaji spice', price: 0 },
		{ id: 'no-onions', name: 'No onions', price: 0 }
	],
	'pepper-soup': [
		{ id: 'extra-meat', name: 'Extra meat or fish', price: 2000 },
		{ id: 'white-rice', name: 'Side of white rice', price: 1000 },
		{ id: 'extra-hot', name: 'Extra hot', price: 0 }
	],
	beans: [
		{ id: 'extra-dodo', name: 'Extra dodo', price: 500 },
		{ id: 'agege-bread', name: 'Agege bread', price: 500 },
		{ id: 'less-pepper', name: 'Less pepper', price: 0 }
	],
	'small-chops': [
		{ id: 'party-pack', name: 'Party pack (double)', price: 1000 },
		{ id: 'pepper-dip', name: 'Pepper dip', price: 200 }
	],
	drinks: [
		{ id: 'large', name: 'Large bottle', price: 500 },
		{ id: 'no-ice', name: 'No ice', price: 0 }
	],
	specials: [
		{ id: 'large', name: 'Large portion', price: 3000 },
		{ id: 'extra-pepper', name: 'Extra pepper', price: 0 }
	]
};

export const products = menu.map((product, index) => ({
	id: `food-${index + 1}`,
	...product,
	extras: categoryExtras[product.category] ?? []
}));
