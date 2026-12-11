import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from argparse import Namespace
from email.utils import formatdate

spec = importlib.util.spec_from_file_location('discovery', Path(__file__).parents[2] / 'scripts/autocluster-media/fetch_google_news.py')
discovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(discovery)

class DiscoveryTest(unittest.TestCase):
    def test_same_publisher_story_with_rss_prefix_is_duplicate(self):
        article={'title':'एसीडीआरआयच्या प्रशिक्षण केंद्राचा विस्तार','publisher':'Sakal','date':'2026-09-01'}
        rss={**article,'title':'Pune News : '+article['title'],'publisher':'Esakal'}
        self.assertEqual(discovery.story_key(article),discovery.story_key(rss))
        self.assertNotEqual(discovery.story_key(article),discovery.story_key({**article,'publisher':'Loksatta'}))

    def test_marathi_suffix_and_bilingual_editions(self):
        self.assertTrue(discovery.relevant_headline('एसीडीआरआयच्या प्रशिक्षण केंद्राचा विस्तार'))
        self.assertIn('ceid=IN%3Aen', discovery.feed_url('ACDRI संचालक', 10, 'en'))
        self.assertIn('ceid=IN%3Amr', discovery.feed_url('ACDRI संचालक', 10, 'mr'))
        self.assertEqual({w['language'] for w in discovery.WATCHES}, {'en', 'mr'})

    def test_a_watch_can_name_its_edition_and_the_rest_search_both(self):
        editions = {}
        for watch in discovery.WATCHES:
            editions.setdefault(watch['id'], set()).add(watch['language'])
        self.assertEqual(editions['venue'], {'en'})
        self.assertEqual(editions['venue-mr'], {'mr'})
        self.assertEqual(editions['pcmc'], {'en', 'mr'})

    def test_daily_run_preserves_curated_articles(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);(root/'components/autocluster-media').mkdir(parents=True);output=root/'components/autocluster-media/google-news-alerts.json'
            original={'id':'GN-CURATED','title':'Industry summit opens today','status':'Partially verified'}
            output.write_text(json.dumps([original]))
            with patch.object(discovery,'ROOT',root),patch.object(discovery,'OUTPUT_PATH',output),patch.object(discovery,'parse_args',return_value=Namespace(days=10,max_per_query=50,dry_run=False)),patch.object(discovery,'BING_QUERIES',[]),patch.object(discovery,'WATCHES',[{'label':'A'}]),patch.object(discovery,'fetch_watch',return_value=[]):
                self.assertEqual(discovery.main(),0)
            self.assertEqual(json.loads(output.read_text()),[original])

    def test_relevance_uses_headline_not_query_or_generic_industry_terms(self):
        # Headlines that tie the name to this institute (ACDRI, Chinchwad / Pimpri-Chinchwad / PCMC / Pune, its exhibition
        # centre) or that name the Managing Director in full count; Marathi case endings are allowed after the last word.
        for title in ['ACDRI launches EV training programme', 'Auto Cluster Chinchwad signs skilling MoU',
                      'Autocluster PCMC opens testing lab', 'Pimpri-Chinchwad Auto Cluster expands',
                      'Pune Auto Cluster signs skilling MoU', 'Expo opens at Auto Cluster Exhibition Centre',
                      'Shrikrishna Gadgil on EV skills', 'Gadgil, Auto Cluster MD, urges MSME upgrades',
                      'पुणे ऑटो क्लस्टरच्या वतीने कार्यशाळा', 'पिंपरी-चिंचवड ऑटोक्लस्टरमध्ये प्रशिक्षण',
                      'श्रीकृष्ण गाडगीळ यांचे मार्गदर्शन']:
            self.assertTrue(discovery.relevant_headline(title), title)
        # Other places' auto clusters, bare names, look-alikes and other people called Gadgil do not.
        for title in ['Marathwada Auto Cluster opens new plant', 'Zhejiang, Geely Deepen Ties to Build World-Class Auto Cluster',
                      'San Luis Potosi auto cluster sees potential for Chinese manufacturing investment',
                      'Auto cluster demand rises in Chennai', 'Autocluster expands', 'Auto clusters push MSME exports',
                      'मराठवाडा ऑटो क्लस्टरचे डॉ. अभय कुलकर्णी यांचे मार्गदर्शन',
                      'Madhav Gadgil on the Western Ghats', 'Gadgil jewellers opens new showroom',
                      'Homeless man steals seven seized pistols', 'Pune MSMEs get support', 'NotACDRI headline',
                      'PCMC road repairs begin', 'Automobile clusters of Chennai']:
            self.assertFalse(discovery.relevant_headline(title), title)

    def test_presence_label_names_the_tracked_person_or_the_organisation(self):
        self.assertEqual(discovery.presence_for('Shrikrishna Gadgil inaugurates EV lab', 'gadgil'), 'Shrikrishna Gadgil mention')
        self.assertEqual(discovery.presence_for('Autocluster PCMC opens testing lab', 'pcmc'), 'Auto Cluster mention')

    @staticmethod
    def _feed(title):
        xml = ('<rss><channel><item><title>%s - The Machine Maker</title><link>https://news.google.com/rss/articles/X1</link>'
               '<pubDate>%s</pubDate><source url="https://themachinemaker.com">The Machine Maker</source></item></channel></rss>'
               % (title, formatdate(usegmt=True))).encode('utf-8')

        class Response(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False
        return Response(xml)

    def test_exact_phrase_watch_keeps_a_body_mention_but_other_watches_need_the_headline(self):
        headline = 'CII to host NexGen Mobility and Surface Coating shows in Pune'
        with patch.object(discovery.time, 'sleep'), patch.object(discovery.urllib.request, 'urlopen', side_effect=lambda *a, **k: self._feed(headline)):
            exact = discovery.fetch_watch({'id': 'venue', 'label': 'Venue', 'query': '"x"', 'language': 'en', 'exactPhrase': True}, 30, 50)
            loose = discovery.fetch_watch({'id': 'pcmc', 'label': 'Loose', 'query': 'y', 'language': 'en'}, 30, 50)
        self.assertEqual(len(exact), 1)
        self.assertEqual(exact[0]['status'], 'Unverified')
        self.assertIn('does not name the institute', exact[0]['notes'])
        self.assertIn('mention is in the article text', exact[0]['description'])
        self.assertEqual(loose, [])

    def test_a_headline_naming_the_institute_is_kept_on_any_watch_without_the_review_note(self):
        with patch.object(discovery.time, 'sleep'), patch.object(discovery.urllib.request, 'urlopen', side_effect=lambda *a, **k: self._feed('ACDRI opens EV testing lab')):
            loose = discovery.fetch_watch({'id': 'pcmc', 'label': 'Loose', 'query': 'y', 'language': 'en'}, 30, 50)
        self.assertEqual(len(loose), 1)
        self.assertNotIn('does not name', loose[0]['notes'])

    def test_first_seen_is_stable_and_partial_failure_is_recorded(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'components/autocluster-media').mkdir(parents=True)
            output = root / 'components/autocluster-media/google-news-alerts.json'
            original = {'id': 'GN-1', 'title': 'ACDRI news', 'date': '2026-08-01', 'firstSeenAt': '2026-09-01T10:00:00Z'}
            output.write_text(json.dumps([original]))
            updated = {**original, 'firstSeenAt': '2026-09-10T10:00:00Z'}
            with patch.object(discovery, 'ROOT', root), patch.object(discovery, 'OUTPUT_PATH', output), patch.object(discovery, 'parse_args', return_value=Namespace(days=10, max_per_query=50, dry_run=False)), patch.object(discovery, 'BING_QUERIES', []), patch.object(discovery, 'WATCHES', [{'label': 'A'}, {'label': 'B'}]), patch.object(discovery, 'fetch_watch', side_effect=[[updated], RuntimeError('offline')]):
                self.assertEqual(discovery.main(), 0)
            self.assertEqual(json.loads(output.read_text())[0]['firstSeenAt'], original['firstSeenAt'])
            status = json.loads((root / 'components/autocluster-media/discovery-status.json').read_text())
            self.assertEqual(status['state'], 'partial')
            self.assertEqual(status['failedWatches'], 1)
            self.assertEqual(status['newItems'], 0)

    def test_same_source_url_does_not_create_another_id(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);(root/'components/autocluster-media').mkdir(parents=True);output=root/'components/autocluster-media/google-news-alerts.json'
            original={'id':'GN-OLD','title':'ACDRI news','url':'https://example.test/story','date':'2026-09-01'}
            output.write_text(json.dumps([original]))
            changed={**original,'id':'GN-NEW','publisher':'New publisher spelling','date':'2026-09-02'}
            with patch.object(discovery,'ROOT',root),patch.object(discovery,'OUTPUT_PATH',output),patch.object(discovery,'parse_args',return_value=Namespace(days=10,max_per_query=50,dry_run=False)),patch.object(discovery,'BING_QUERIES',[]),patch.object(discovery,'WATCHES',[{'label':'A'}]),patch.object(discovery,'fetch_watch',return_value=[changed]):
                self.assertEqual(discovery.main(),0)
            self.assertEqual(len(json.loads(output.read_text())),1)

    def test_all_watches_failing_does_not_overwrite_archive(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / 'alerts.json'
            output.write_text('[]')
            with patch.object(discovery, 'OUTPUT_PATH', output), patch.object(discovery, 'parse_args', return_value=Namespace(days=10, max_per_query=50, dry_run=False)), patch.object(discovery, 'BING_QUERIES', []), patch.object(discovery, 'WATCHES', [{'label': 'A'}]), patch.object(discovery, 'fetch_watch', side_effect=RuntimeError('offline')):
                self.assertEqual(discovery.main(), 1)
            self.assertEqual(output.read_text(), '[]')

    # ---- Bing News -----------------------------------------------------------------------------------------------

    @staticmethod
    def _bing_feed(items):
        body = ''.join(
            '<item><title>%s</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;tid=1&amp;url=%s&amp;c=1&amp;mkt=en-in</link>'
            '<description>%s</description><pubDate>%s</pubDate><News:Source>%s</News:Source></item>' % (title, url, summary, formatdate(usegmt=True), source)
            for title, url, summary, source in items)
        xml = ('<?xml version="1.0"?><rss version="2.0" xmlns:News="https://www.bing.com/news/search?q=x"><channel>%s</channel></rss>' % body).encode('utf-8')

        class Response(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False
        return Response(xml)

    def test_bing_result_is_read_from_the_direct_article_address_and_the_host_names_the_outlet(self):
        feed = self._bing_feed([('ACDRI opens EV testing lab', 'https%3a%2f%2ftimesofindia.indiatimes.com%2fcity%2fpune%2fx%2farticleshow%2f1.cms', 'Short summary.', 'Indiatimes')])
        with patch.object(discovery.time, 'sleep'), patch.object(discovery.urllib.request, 'urlopen', return_value=feed):
            found = discovery.fetch_bing_query({'id': 'acdri', 'label': 'ACDRI', 'language': 'en', 'query': 'ACDRI Pune'}, 30, 50)
        self.assertEqual(len(found), 1)
        record = found[0]
        self.assertEqual(record['url'], 'https://timesofindia.indiatimes.com/city/pune/x/articleshow/1.cms')
        self.assertEqual(record['publisher'], 'Times of India')
        self.assertTrue(record['id'].startswith('BN-'))
        self.assertEqual((record['status'], record['sourceSearchStatus']), ('Unverified', 'bing-news-rss'))
        self.assertFalse(record['needsArticleCheck'])

    def test_bing_result_whose_headline_and_summary_do_not_name_the_institute_needs_the_article(self):
        feed = self._bing_feed([
            ('Pune hosts ERP Expo from today', 'https%3a%2f%2fexample.test%2fa', 'The expo is held at the Auto Cluster Exhibition Center in Pimpri Chinchwad.', 'Example'),
            ('Pune hosts another expo', 'https%3a%2f%2fexample.test%2fb', 'An expo opens in Pune this week.', 'Example')])
        with patch.object(discovery.time, 'sleep'), patch.object(discovery.urllib.request, 'urlopen', return_value=feed):
            found = discovery.fetch_bing_query({'id': 'x', 'label': 'X', 'language': 'en', 'query': 'x'}, 30, 50)
        self.assertEqual([record['needsArticleCheck'] for record in found], [False, True])
        self.assertIn('summary does', found[0]['description'])
        self.assertIn('article text', found[1]['description'])

    def test_qualified_mention_needs_the_place_next_to_auto_cluster(self):
        for text in ['The expo is held at the Auto Cluster Exhibition Center in Chinchwad.', 'a meeting at Auto Cluster in Chinchwad',
                     'Pimpri-Chinchwad Auto Cluster signs MoU', 'ACDRI opens lab', 'चिंचवड येथील ऑटो क्लस्टर मध्ये प्रदर्शन', 'event at the Autocluster, Pimpri']:
            self.assertTrue(discovery.qualified_mention(text), text)
        for text in ['Marathwada Auto Cluster opens new plant in Aurangabad', 'The Auto Cluster belt, which includes Pune, is growing',
                     'Auto clusters push MSME exports', 'PCMC road repairs begin near Chinchwad station',
                     'Auto Cluster in the Chakan industrial area, a long way from Pimpri on the old highway map']:
            self.assertFalse(discovery.qualified_mention(text), text)

    def test_article_text_check_adds_confirmed_bing_results_only_and_skips_known_stories(self):
        pages = {'https://example.test/yes': 'The expo is at the Auto Cluster Exhibition Center, Chinchwad.',
                 'https://example.test/no': 'A different expo at another venue in Pune.', 'https://example.test/blocked': None}

        # Drive main() with the parsed feed and the page reader replaced.
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder); (root / 'components/autocluster-media').mkdir(parents=True); output = root / 'components/autocluster-media/google-news-alerts.json'
            query = {'id': 'x', 'label': 'X', 'language': 'en', 'query': 'x'}
            with patch.object(discovery, 'ROOT', root), patch.object(discovery, 'OUTPUT_PATH', output), \
                    patch.object(discovery, 'parse_args', return_value=Namespace(days=10, max_per_query=50, dry_run=False)), \
                    patch.object(discovery, 'WATCHES', [{'label': 'A'}]), patch.object(discovery, 'fetch_watch', return_value=[]), \
                    patch.object(discovery, 'BING_QUERIES', [query]), patch.object(discovery.time, 'sleep'), \
                    patch.object(discovery.urllib.request, 'urlopen', side_effect=lambda *a, **k: self._bing_feed([
                        ('Expo opens in Pune', 'https%3a%2f%2fexample.test%2fyes', 'Summary.', 'Example'),
                        ('Another expo opens in Pune', 'https%3a%2f%2fexample.test%2fno', 'Summary.', 'Example'),
                        ('Blocked page expo in Pune', 'https%3a%2f%2fexample.test%2fblocked', 'Summary.', 'Example')])), \
                    patch.object(discovery, 'read_article_text', side_effect=lambda url: pages[url]):
                self.assertEqual(discovery.main(), 0)
                kept = json.loads(output.read_text(encoding='utf-8'))
                self.assertEqual([record['url'] for record in kept], ['https://example.test/yes'])
                self.assertNotIn('needsArticleCheck', kept[0])
                self.assertEqual(kept[0]['verificationMethod'], 'Automated discovery; article text read')
                # A second run finds the same story by its address and adds nothing.
                self.assertEqual(discovery.main(), 0)
                self.assertEqual(len(json.loads(output.read_text(encoding='utf-8'))), 1)
            with patch.object(discovery, 'ROOT', root), patch.object(discovery, 'OUTPUT_PATH', output), \
                    patch.object(discovery, 'parse_args', return_value=Namespace(days=10, max_per_query=50, dry_run=False, skip_bing=True)), \
                    patch.object(discovery, 'WATCHES', [{'label': 'A'}]), patch.object(discovery, 'fetch_watch', return_value=[]), \
                    patch.object(discovery, 'BING_QUERIES', [query]), \
                    patch.object(discovery, 'fetch_bing_query', side_effect=AssertionError('Bing must not be searched')):
                self.assertEqual(discovery.main(), 0)

    def test_bing_queries_in_the_config_are_specific_to_this_institute(self):
        self.assertGreaterEqual(len(discovery.BING_QUERIES), 5)
        anchor = discovery.re.compile(r'chinchwad|pimpri|pcmc|acdri|auto cluster development|auto cluster exhibition cent|चिंचवड|पिंपरी|एक्झिबिशन', discovery.re.I)
        elsewhere = discovery.re.compile(r'marathwada|chakan|china|mexico|chennai|indore|jharkhand|aurangabad', discovery.re.I)
        for query in discovery.BING_QUERIES:
            self.assertTrue(anchor.search(query['query']), query['id'])
            self.assertFalse(elsewhere.search(query['query']), query['id'])
            self.assertIn(query['language'], ('en', 'mr'))
        self.assertEqual(len({query['id'] for query in discovery.BING_QUERIES}), len(discovery.BING_QUERIES))


if __name__ == '__main__':
    unittest.main()
